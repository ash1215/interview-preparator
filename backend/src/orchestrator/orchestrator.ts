// Owns the per-interview coordinators and the state they share (PLAN P4.5, P4.8). The hub hands
// client messages here; the REST layer calls `dispose` when an interview is deleted; shutdown
// calls `closeAll` (this closes PLAN P3.6: no provider process outlives the server).
import {
  RoundTypeSchema,
  encodeTtsFrame,
  pcmBytesToInt16,
  type EvaluationState,
  type InterviewStatus,
  type VoiceSessionConfig,
  type WorkspacePatch,
  type WorkspaceState,
  type WsClientMessage,
  type BinaryFrame,
} from '@ip/shared'
import type { AiProviderRegistry } from '../ai/registry'
import { FlushBarrier } from '../context/flushBarrier'
import { LiveWorkspaceCache } from '../context/liveWorkspaceCache'
import { redactForClient } from '../context/snapshotMapper'
import type { Repositories } from '../db/repositories'
import type { Logger } from '../logger'
import { bindRound } from '../rounds/registry'
import type { InterviewFs } from '../storage/interviewFs'
import { createSpeechOutput } from '../voice/speechOutput'
import { VoiceController, type VoiceFlushResult } from '../voice/voiceController'
import type { VoiceProviders } from '../voice/types'
import { realScheduler, type Scheduler } from '../util/scheduler'
import type { ClientContext, WsHub } from '../websocket/wsHub'
import { InterviewCoordinator } from './interviewCoordinator'
import { InterviewFinisher, type EndReason } from './interviewFinisher'

export { EndInterviewError } from './interviewFinisher'

/** Voice services shared by every interview. Absent when voice is not wired (tests, minimal runs). */
export interface VoiceServices {
  providers: VoiceProviders
  sttPrompt?: string
}

/**
 * An interview with no open tab is unloaded after this long (PLAN P11.3). Its clock already stopped
 * when the last tab left and its state is in the database, so the next connection rebuilds it.
 */
export const IDLE_REAP_MS = 30 * 60_000

export interface OrchestratorDeps {
  repos: Repositories
  interviewFs: InterviewFs
  providers: AiProviderRegistry
  /** Sends a message to every tab connected to the interview. */
  broadcast: WsHub['broadcast']
  /** Sends a binary frame to every tab connected to the interview (TTS audio). */
  broadcastBinary?: (interviewId: string, bytes: Uint8Array) => void
  /** Closes every tab connected to the interview. */
  disconnect: WsHub['closeInterview']
  voice?: VoiceServices
  log: Logger
  now?: () => number
  scheduler?: Scheduler
  /** Idle time before an interview with no open tab is unloaded. Defaults to `IDLE_REAP_MS`. */
  idleReapMs?: number
}

export interface Orchestrator {
  readonly workspaces: LiveWorkspaceCache
  readonly flush: FlushBarrier
  handle(ctx: ClientContext, message: WsClientMessage): Promise<void>
  /** A binary frame from the browser (microphone PCM). */
  handleBinary(ctx: ClientContext, frame: BinaryFrame): void
  /** A tab connected: counts toward the clock, and the interviewer opens if nothing was said yet. */
  connected(ctx: ClientContext, connections: number): Promise<void>
  disconnected(interviewId: string, connections: number): void
  /** Whether the interview is loaded in memory (its coordinator exists). For tests and diagnostics. */
  isLoaded(interviewId: string): boolean
  activeStream(interviewId: string): { turnId: string; text: string } | undefined
  /** The live workspace as it may be shown to the browser. */
  workspaceForClient(interviewId: string): WorkspaceState
  /**
   * Ends the interview and starts its scorecard in the background (PLAN P7.2). Idempotent. Throws
   * `EndInterviewError` for an unknown interview, one that cannot be ended, or a bad `patch`.
   */
  endInterview(
    interviewId: string,
    options?: { patch?: WorkspacePatch; reason?: EndReason },
  ): { status: InterviewStatus; evaluation: EvaluationState }
  evaluationState(interviewId: string): EvaluationState
  /** Resolves when the scorecard of this interview is no longer being made. For tests. */
  whenEvaluated(interviewId: string): Promise<void>
  /** Stops the turn, the provider session and the clock, and forgets the interview. */
  dispose(interviewId: string): Promise<void>
  /** Shutdown: ends every turn and every provider process. */
  closeAll(): Promise<void>
}

export function createOrchestrator(deps: OrchestratorDeps): Orchestrator {
  const { repos, interviewFs, providers, log } = deps
  const now = deps.now ?? Date.now
  const scheduler = deps.scheduler ?? realScheduler
  const coordinators = new Map<string, InterviewCoordinator>()
  const voices = new Map<string, VoiceController>()
  const reapTimers = new Map<string, unknown>()
  const idleReapMs = deps.idleReapMs ?? IDLE_REAP_MS

  function cancelReap(interviewId: string): void {
    const handle = reapTimers.get(interviewId)
    if (handle === undefined) return
    scheduler.clear(handle)
    reapTimers.delete(interviewId)
  }

  function armReap(interviewId: string): void {
    cancelReap(interviewId)
    reapTimers.set(
      interviewId,
      scheduler.set(() => {
        reapTimers.delete(interviewId)
        void reapIdle(interviewId)
      }, idleReapMs),
    )
  }

  /**
   * Unloads an interview that nobody has had open for `idleReapMs`. The workspace cache is kept on
   * purpose: it can hold editor state that was never flushed to a snapshot.
   */
  async function reapIdle(interviewId: string): Promise<void> {
    const coordinator = coordinators.get(interviewId)
    if (!coordinator) return
    // A turn still running with no tab open: wait for it to finish, then look again.
    if (coordinator.isBusy()) {
      armReap(interviewId)
      return
    }
    coordinators.delete(interviewId)
    voices.get(interviewId)?.dispose()
    voices.delete(interviewId)
    flush.cancel(interviewId)
    try {
      await coordinator.shutdown()
      log.info({ interviewId }, 'idle interview unloaded')
    } catch (err) {
      log.warn({ err, interviewId }, 'unloading an idle interview failed')
    }
  }

  const workspaces = new LiveWorkspaceCache({
    repos,
    initialState: (interviewId) => {
      const interview = repos.interviews.getById(interviewId)
      if (!interview) throw new Error(`no interview ${interviewId}`)
      const round = bindRound(RoundTypeSchema.parse(interview.roundType), interview.config)
      const problem = interview.problemId
        ? (repos.problems.getById(interview.problemId) ?? null)
        : null
      return round.buildInitialWorkspace(problem)
    },
  })
  const flush = new FlushBarrier({ cache: workspaces, scheduler })
  const finisher = new InterviewFinisher({
    repos,
    interviewFs,
    providers,
    workspaces,
    broadcast: (interviewId, message) => deps.broadcast(interviewId, message),
    settle: async (interviewId) => {
      await coordinators.get(interviewId)?.shutdown()
      flush.cancel(interviewId)
    },
    log,
    now,
  })

  /** Asks the open tabs to flush their editor and whiteboard state, bounded by the flush deadline. */
  async function flushWorkspace(interviewId: string): Promise<VoiceFlushResult> {
    const started = now()
    // Always ask for the picture. The scene version the server knows here can be stale: the board drawn
    // since the last sync arrives in this flush's own patch, so a board drawn just before speaking was
    // invisible to the check and the AI got the text description without the picture. The client draws
    // nothing when there is no board.
    const needWhiteboardPng = true
    const result = await flush.request(
      interviewId,
      (message) => deps.broadcast(interviewId, message),
      { needWhiteboardPng },
    )
    if (result.patchError) {
      deps.broadcast(interviewId, {
        type: 'error',
        code: 'VALIDATION_ERROR',
        message: result.patchError,
        recoverable: true,
      })
    }
    return {
      flushMs: now() - started,
      ...(result.whiteboardPngBase64 ? { whiteboardPngBase64: result.whiteboardPngBase64 } : {}),
    }
  }

  /** The spoken side of a reply, when TTS is installed. Audio goes out as `0x02` frames. */
  function speechFactory(
    interviewId: string,
  ):
    | ((input: {
        turnId: string
        utteranceSeq: number
        voice: VoiceSessionConfig
      }) => ReturnType<typeof createSpeechOutput>)
    | undefined {
    const tts = deps.voice?.providers.tts
    const sendBytes = deps.broadcastBinary
    if (!tts || !sendBytes) return undefined
    return ({ turnId, utteranceSeq, voice }) =>
      createSpeechOutput({
        utteranceSeq,
        provider: tts,
        voiceId: voice.voiceId,
        speed: voice.speed,
        now,
        sendSentence: (seq, spokenText) =>
          deps.broadcast(interviewId, {
            type: 'ai.tts_sentence',
            turnId,
            utteranceSeq: seq,
            spokenText,
          }),
        sendAudio: (seq, sampleHz, pcm) =>
          sendBytes(interviewId, encodeTtsFrame(seq, sampleHz, pcm)),
        onError: (error) =>
          deps.broadcast(interviewId, {
            type: 'error',
            code: error.code,
            message: error.message,
            recoverable: true,
          }),
      })
  }

  /** The coordinator for an interview that exists, or `undefined` after telling the sender. */
  function coordinatorFor(ctx: ClientContext): InterviewCoordinator | undefined {
    const existing = coordinators.get(ctx.interviewId)
    if (existing) return existing
    const interview = repos.interviews.getById(ctx.interviewId)
    if (!interview) {
      ctx.sendError('NOT_FOUND', 'Interview not found', false)
      return undefined
    }
    const created = new InterviewCoordinator(
      {
        interviewId: ctx.interviewId,
        repos,
        interviewFs,
        providers,
        workspaces,
        broadcast: (message) => deps.broadcast(ctx.interviewId, message),
        log,
        now,
        scheduler,
        speech: speechFactory(ctx.interviewId),
        onTimeUp: () => {
          try {
            finisher.end(ctx.interviewId, { reason: 'time_up' })
          } catch (err) {
            log.error(
              { err, interviewId: ctx.interviewId },
              'ending the interview at time-up failed',
            )
          }
        },
      },
      interview,
    )
    coordinators.set(ctx.interviewId, created)
    return created
  }

  /** The voice controller for an interview, created on first use. */
  function voiceFor(ctx: ClientContext): VoiceController | undefined {
    const existing = voices.get(ctx.interviewId)
    if (existing) return existing
    const coordinator = coordinatorFor(ctx)
    if (!coordinator) return undefined
    const services = deps.voice
    if (!services) {
      ctx.sendError('STT_UNAVAILABLE', 'Voice is not set up on this server', true)
      return undefined
    }
    const interview = repos.interviews.getById(ctx.interviewId)
    if (!interview) return undefined
    const interviewId = ctx.interviewId
    const created = new VoiceController(
      {
        interviewId,
        providers: services.providers,
        ...(services.sttPrompt ? { sttPrompt: services.sttPrompt } : {}),
        now,
        log,
        broadcast: (message) => deps.broadcast(interviewId, message),
        coordinator: {
          submitVoice: (senderCtx, submission) =>
            coordinator.submitCandidate(senderCtx, { ...submission, inputMode: 'voice' }),
          stop: () => coordinator.stop(),
          isBusy: () => coordinator.isBusy(),
        },
        flush: () => flushWorkspace(interviewId),
      },
      interview.voiceConfig,
    )
    voices.set(interviewId, created)
    return created
  }

  return {
    workspaces,
    flush,

    async handle(ctx, message) {
      if (message.type === 'workspace.flush_ack') {
        // Late or foreign acknowledgements are dropped quietly: the barrier already moved on.
        flush.acknowledge(ctx.interviewId, message)
        return
      }
      if (message.type === 'voice.configure') {
        return configureVoice(ctx, message.config)
      }
      const coordinator = coordinatorFor(ctx)
      if (!coordinator) return
      switch (message.type) {
        case 'chat.send':
          return coordinator.chatSend(ctx, message)
        case 'chat.stop':
          return coordinator.stop()
        case 'chat.retry':
          return coordinator.retry(ctx)
        case 'workspace.sync':
          return coordinator.workspaceSync(ctx, message.patch)
        case 'session.pause_resume':
          return coordinator.pauseResume(ctx, message.action)
        case 'voice.ptt_start':
          voiceFor(ctx)?.pttStart(ctx)
          return
        case 'voice.ptt_commit':
          voiceFor(ctx)?.pttCommit(ctx, {
            ...(message.patch ? { patch: message.patch } : {}),
            ...(message.whiteboardPngBase64
              ? { whiteboardPngBase64: message.whiteboardPngBase64 }
              : {}),
          })
          return
        case 'voice.barge_in':
          return coordinator.stop()
        case 'voice.playback_status':
          voiceFor(ctx)?.playbackStatus(message.playing)
          return
        default:
          // Every client message type is handled above; this only keeps the switch exhaustive.
          ctx.sendError('UNSUPPORTED_MESSAGE', 'That message is not available yet')
      }
    },

    handleBinary(ctx, frame) {
      if (frame.kind !== 'mic') {
        ctx.sendError('UNSUPPORTED_MESSAGE', 'Only microphone audio is accepted from the browser')
        return
      }
      voiceFor(ctx)?.onMic(ctx, pcmBytesToInt16(frame.pcm))
    },

    async connected(ctx, connections) {
      cancelReap(ctx.interviewId)
      const coordinator = coordinatorFor(ctx)
      if (!coordinator) return
      coordinator.setConnections(connections)
      await coordinator.ensureOpened()
    },

    disconnected(interviewId, connections) {
      const coordinator = coordinators.get(interviewId)
      if (!coordinator) return
      coordinator.setConnections(connections)
      if (connections === 0) armReap(interviewId)
    },

    isLoaded: (interviewId) => coordinators.has(interviewId),

    activeStream: (interviewId) => coordinators.get(interviewId)?.activeStream(),

    workspaceForClient: (interviewId) => redactForClient(workspaces.get(interviewId)),

    endInterview: (interviewId, options) => finisher.end(interviewId, options),
    evaluationState: (interviewId) => finisher.evaluationState(interviewId),
    whenEvaluated: (interviewId) => finisher.whenIdle(interviewId),

    async dispose(interviewId) {
      cancelReap(interviewId)
      await finisher.cancel(interviewId)
      const coordinator = coordinators.get(interviewId)
      coordinators.delete(interviewId)
      voices.get(interviewId)?.dispose()
      voices.delete(interviewId)
      await coordinator?.shutdown()
      flush.cancel(interviewId)
      deps.disconnect(interviewId)

      const interview = repos.interviews.getById(interviewId)
      if (interview && providers.has(interview.aiProviderId)) {
        try {
          await providers
            .get(interview.aiProviderId)
            .disposeSession(interviewId, interviewFs.paths(interviewId).root)
        } catch (err) {
          // The interview is being deleted either way. Report it and carry on.
          log.warn({ err, interviewId }, 'provider session cleanup failed')
        }
      }
      workspaces.forget(interviewId)
    },

    async closeAll() {
      for (const interviewId of [...reapTimers.keys()]) cancelReap(interviewId)
      await finisher.cancel()
      const all = [...coordinators.values()]
      coordinators.clear()
      for (const voice of voices.values()) voice.dispose()
      voices.clear()
      await Promise.allSettled(all.map((c) => c.shutdown()))
      await providers.closeAll()
    },
  }

  /** `voice.configure`: stored with the interview, and applied to the live controller at once. */
  function configureVoice(ctx: ClientContext, config: VoiceSessionConfig): void {
    if (!coordinatorFor(ctx)) return
    repos.interviews.update(ctx.interviewId, { voiceConfig: config })
    voiceFor(ctx)?.configure(config)
  }
}
