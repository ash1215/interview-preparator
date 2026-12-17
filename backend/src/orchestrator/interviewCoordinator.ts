// One coordinator per interview (DESIGN §5.1, PLAN P4.5, P4.6). It owns the turn state machine for
// the text path:
//
//   idle -> collecting_context -> streaming_ai -> idle
//                  \________________\-> aborting -> idle      (chat.stop, delete, shutdown)
//
// Only one turn runs at a time. The mutex is a plain state check made before any `await`, so two
// messages cannot both pass it. A candidate turn is saved before the AI is called, so a crash or
// a provider failure leaves a turn that `chat.retry` can answer.
import { randomUUID } from 'node:crypto'
import {
  RoundTypeSchema,
  type ErrorCode,
  type InterviewStatus,
  type VoiceSessionConfig,
  type WorkspacePatch,
  type WsClientMessage,
  type WsServerMessage,
} from '@ip/shared'
import { AiProviderError, type AiErrorCode } from '../ai/types'
import { UnknownAiProviderError, type AiProviderRegistry } from '../ai/registry'
import { assembleTurnPrompt } from '../context/promptAssembler'
import { loadPreviousSent } from '../context/sentHistory'
import {
  decodeWhiteboardPng,
  saveWhiteboardPng,
  whiteboardAttachment,
} from '../context/whiteboardImages'
import { snapshotToState } from '../context/snapshotMapper'
import type { LiveWorkspaceCache } from '../context/liveWorkspaceCache'
import { WorkspacePatchError } from '../context/workspaceMerge'
import { toTurnDto } from '../db/mappers'
import type { Repositories } from '../db/repositories'
import type { InterviewRow, TurnRow } from '../db/schema'
import type { Logger } from '../logger'
import {
  TWIST_START_FRACTION,
  elapsedFraction,
  remainingNudge,
  resolvePhase,
  turnTimeNudge,
} from '../rounds/phases'
import { bindRound } from '../rounds/registry'
import type { BoundRound } from '../rounds/types'
import type { InterviewFs } from '../storage/interviewFs'
import type { Scheduler } from '../util/scheduler'
import type { ClientContext } from '../websocket/wsHub'
import type { SpeechOutput } from '../voice/speechOutput'
import { InterviewClock } from './interviewClock'
import { buildInterviewerSystemPrompt } from './systemPrompt'

export const PHASE_TICK_MS = 10_000
/** The assembled envelope kept on a turn for debugging. Longer prompts are cut. */
export const MAX_DEBUG_PROMPT_CHARS = 100_000
const REMEMBERED_CLIENT_TURNS = 100

export type CoordinatorState = 'idle' | 'collecting_context' | 'streaming_ai' | 'aborting'

export interface CoordinatorDeps {
  interviewId: string
  repos: Repositories
  interviewFs: InterviewFs
  providers: AiProviderRegistry
  workspaces: LiveWorkspaceCache
  /** Sends to every tab connected to this interview. */
  broadcast: (message: WsServerMessage) => void
  log: Logger
  now: () => number
  scheduler: Scheduler
  /** The active time of the round has run out. The interview should end. */
  onTimeUp?: () => void
  /**
   * Starts the spoken side of a reply (DESIGN §9.2). Absent when voice output is not installed; the
   * coordinator only calls it when the interview has voice and TTS switched on.
   */
  speech?: (input: {
    turnId: string
    utteranceSeq: number
    voice: VoiceSessionConfig
  }) => SpeechOutput
}

type ChatSend = Extract<WsClientMessage, { type: 'chat.send' }>

/** A candidate message, typed or spoken, on its way into the turn pipeline. */
export interface CandidateInput {
  clientTurnId: string
  text: string
  inputMode: 'text' | 'voice'
  patch?: WorkspacePatch
  whiteboardPngBase64?: string
  metrics?: { sttMs?: number; flushMs?: number }
}

interface ActiveTurn {
  turnId: string
  abort: AbortController
  /** Reply text streamed so far. */
  text: string
  /** `ai.turn_start` has been sent, so clients know this turn id. */
  announced: boolean
  done: Promise<void>
  finish: () => void
  speech?: SpeechOutput
  /** The reply completed and its speech was handed off, so the turn must not abort it. */
  speechFinished: boolean
}

interface Failure {
  code: ErrorCode
  message: string
  recoverable: boolean
}

const ABORTED = Symbol('aborted')

/** A promise that resolves with `ABORTED` when the signal fires, and a way to detach the listener. */
function watchAbort(signal: AbortSignal): {
  aborted: Promise<typeof ABORTED>
  dispose: () => void
} {
  let dispose = () => {}
  const aborted = new Promise<typeof ABORTED>((resolve) => {
    if (signal.aborted) {
      resolve(ABORTED)
      return
    }
    const onAbort = () => resolve(ABORTED)
    signal.addEventListener('abort', onAbort, { once: true })
    dispose = () => signal.removeEventListener('abort', onAbort)
  })
  return { aborted, dispose }
}

function failureFromAiCode(code: AiErrorCode, message: string, recoverable: boolean): Failure {
  return {
    code: code === 'AI_PROVIDER_UNAVAILABLE' ? 'PROVIDER_UNAVAILABLE' : 'PROVIDER_FAILED',
    message,
    recoverable,
  }
}

function failureFromError(err: unknown): Failure {
  if (err instanceof UnknownAiProviderError) {
    return { code: 'PROVIDER_UNAVAILABLE', message: err.message, recoverable: false }
  }
  if (err instanceof AiProviderError) {
    return failureFromAiCode(err.code, err.message, err.recoverable)
  }
  return {
    code: 'INTERNAL_ERROR',
    message: 'Something went wrong while preparing the interviewer reply',
    recoverable: true,
  }
}

export class InterviewCoordinator {
  private current: CoordinatorState = 'idle'
  private active: ActiveTurn | undefined
  private readonly clock: InterviewClock
  private round: BoundRound | undefined
  private connections = 0
  private tickHandle: unknown
  private lastRemainingMs = 0
  private lastTickPhase = ''
  private utteranceSeq: number
  /** `clientTurnId` -> persisted candidate turn id, so a re-sent message is not saved twice. */
  private readonly clientTurns = new Map<string, string>()
  /** Speech of the last completed reply, which may still be playing. `stop` ends it. */
  private lastSpeech: SpeechOutput | undefined

  constructor(
    private readonly deps: CoordinatorDeps,
    interview: InterviewRow,
  ) {
    this.clock = new InterviewClock(
      { elapsedActiveMs: interview.elapsedActiveMs, lastResumedAt: interview.lastResumedAt },
      deps.now,
    )
    this.utteranceSeq = deps.repos.turns
      .listByInterview(deps.interviewId)
      .filter((t) => t.role === 'interviewer').length
  }

  get state(): CoordinatorState {
    return this.current
  }

  /** True while a candidate message would be refused (a reply is being prepared or streamed). */
  isBusy(): boolean {
    return this.current !== 'idle'
  }

  /** The reply being streamed, for a tab that connects mid-turn. */
  activeStream(): { turnId: string; text: string } | undefined {
    const turn = this.active
    return turn?.announced ? { turnId: turn.turnId, text: turn.text } : undefined
  }

  // ── Candidate messages ────────────────────────────────────────────────────

  async chatSend(ctx: ClientContext, message: ChatSend): Promise<void> {
    return this.submitCandidate(ctx, {
      clientTurnId: message.clientTurnId,
      text: message.text,
      inputMode: 'text',
      patch: message.patch,
      whiteboardPngBase64: message.whiteboardPngBase64,
    })
  }

  /**
   * A candidate message, typed (`chat.send`) or spoken (voice). Saves the candidate turn with its
   * workspace snapshot, then runs the AI reply. Resolves when the reply has ended.
   */
  async submitCandidate(ctx: ClientContext, input: CandidateInput): Promise<void> {
    const interview = this.requireActive(ctx)
    if (!interview) return

    const known = this.clientTurns.get(input.clientTurnId)
    if (known) {
      // The same message arrived again (a retry after a reconnect). Acknowledge it, do not repeat it.
      const row = this.deps.repos.turns.getById(known)
      if (row) ctx.send({ type: 'turn.committed', candidateTurn: toTurnDto(row) })
      return
    }
    if (this.current !== 'idle') {
      ctx.sendError('TURN_IN_PROGRESS', 'The interviewer is still replying', true)
      return
    }
    // Take the turn before the first await.
    this.current = 'collecting_context'

    let candidate: TurnRow
    try {
      if (input.patch) this.deps.workspaces.applyPatch(this.id, input.patch)
      if (input.whiteboardPngBase64) await this.acceptWhiteboardPng(input.whiteboardPngBase64)
      const snapshot = this.deps.workspaces.persistSnapshot(this.id)
      candidate = this.deps.repos.turns.append({
        interviewId: this.id,
        role: 'candidate',
        inputMode: input.inputMode,
        contentText: input.text,
        snapshotId: snapshot.id,
        interrupted: false,
        metrics: input.metrics ?? null,
      })
    } catch (err) {
      this.current = 'idle'
      if (err instanceof WorkspacePatchError) {
        ctx.sendError('VALIDATION_ERROR', err.message, true)
        return
      }
      throw err
    }

    this.rememberClientTurn(input.clientTurnId, candidate.id)
    this.deps.broadcast({ type: 'turn.committed', candidateTurn: toTurnDto(candidate) })
    await this.runAiTurn(candidate)
  }

  /**
   * Stores the picture of the whiteboard that came with a message, when it is a real PNG and the
   * board has something on it. A bad picture is dropped: the turn still has the text description.
   */
  private async acceptWhiteboardPng(base64: string): Promise<void> {
    const { workspaces, interviewFs, log } = this.deps
    const state = workspaces.get(this.id)
    if (state.whiteboardSceneVersion === null || !state.whiteboardElements?.length) return
    const png = decodeWhiteboardPng(base64)
    if (!png) {
      log.warn({ interviewId: this.id }, 'whiteboard picture ignored: not a usable PNG')
      return
    }
    try {
      const relpath = await saveWhiteboardPng(
        interviewFs,
        this.id,
        state.whiteboardSceneVersion,
        png,
      )
      workspaces.setWhiteboardImage(this.id, relpath)
    } catch (err) {
      log.warn({ err, interviewId: this.id }, 'saving the whiteboard picture failed')
    }
  }

  /** The interviewer speaks first. Called when a tab connects; does nothing once turns exist. */
  async ensureOpened(): Promise<void> {
    const interview = this.deps.repos.interviews.getById(this.id)
    if (!interview || interview.status !== 'active') return
    if (this.current !== 'idle' || this.deps.repos.turns.lastIndex(this.id) !== -1) return
    this.current = 'collecting_context'
    await this.runAiTurn(null)
  }

  /** Re-runs the AI for the last candidate turn, or the opening when there are no turns. */
  async retry(ctx: ClientContext): Promise<void> {
    const interview = this.requireActive(ctx)
    if (!interview) return
    if (this.current !== 'idle') {
      ctx.sendError('TURN_IN_PROGRESS', 'The interviewer is still replying', true)
      return
    }
    const turns = this.deps.repos.turns.listByInterview(this.id)
    const last = turns[turns.length - 1]
    if (last && last.role !== 'candidate') {
      ctx.sendError('CONFLICT', 'Nothing to retry: the interviewer has already replied', true)
      return
    }
    this.current = 'collecting_context'
    await this.runAiTurn(last ?? null)
  }

  /**
   * Stops the reply in flight and any speech still playing for the last one. A partial reply is
   * kept. Resolves once the turn has ended.
   */
  async stop(): Promise<void> {
    this.lastSpeech?.abort()
    this.lastSpeech = undefined
    const turn = this.active
    if (!turn) return
    this.current = 'aborting'
    turn.abort.abort()
    await turn.done
  }

  // ── Workspace and session control ─────────────────────────────────────────

  /** `workspace.sync`: the hub has already validated the patch's shape. */
  workspaceSync(ctx: ClientContext, patch: WorkspacePatch): void {
    try {
      this.deps.workspaces.applyPatch(this.id, patch)
    } catch (err) {
      if (!(err instanceof WorkspacePatchError)) throw err
      ctx.sendError('VALIDATION_ERROR', err.message, true)
    }
  }

  pauseResume(ctx: ClientContext, action: 'pause' | 'resume'): void {
    const interview = this.deps.repos.interviews.getById(this.id)
    if (!interview) {
      ctx.sendError('NOT_FOUND', 'Interview not found', false)
      return
    }
    const target: InterviewStatus = action === 'pause' ? 'paused' : 'active'
    const from: InterviewStatus = action === 'pause' ? 'active' : 'paused'
    if (interview.status !== from && interview.status !== target) {
      ctx.sendError(
        'INTERVIEW_NOT_ACTIVE',
        `A ${interview.status} interview cannot be ${action}d`,
        true,
      )
      return
    }
    if (interview.status === from) this.deps.repos.interviews.update(this.id, { status: target })
    this.syncClock()
    this.deps.broadcast({ type: 'interview.status', status: target })
  }

  /** Called by the hub whenever a tab connects or disconnects. */
  setConnections(count: number): void {
    this.connections = count
    this.syncClock()
  }

  /** Ends the turn in flight, settles the clock and stops the timer. */
  async shutdown(): Promise<void> {
    this.stopTicking()
    await this.stop()
    if (this.clock.stop()) this.persistClock()
  }

  // ── The AI turn ───────────────────────────────────────────────────────────

  private get id(): string {
    return this.deps.interviewId
  }

  private requireActive(ctx: ClientContext): InterviewRow | undefined {
    const interview = this.deps.repos.interviews.getById(this.id)
    if (!interview) {
      ctx.sendError('NOT_FOUND', 'Interview not found', false)
      return undefined
    }
    if (interview.status !== 'active') {
      ctx.sendError('INTERVIEW_NOT_ACTIVE', `The interview is ${interview.status}`, true)
      return undefined
    }
    return interview
  }

  private rememberClientTurn(clientTurnId: string, turnId: string): void {
    this.clientTurns.set(clientTurnId, turnId)
    if (this.clientTurns.size > REMEMBERED_CLIENT_TURNS) {
      const oldest = this.clientTurns.keys().next().value
      if (oldest !== undefined) this.clientTurns.delete(oldest)
    }
  }

  private roundFor(interview: InterviewRow): BoundRound {
    this.round ??= bindRound(RoundTypeSchema.parse(interview.roundType), interview.config)
    return this.round
  }

  /** Runs one AI turn. The caller has already moved the state out of `idle`. */
  private async runAiTurn(candidate: TurnRow | null): Promise<void> {
    let finish!: () => void
    const done = new Promise<void>((resolve) => {
      finish = resolve
    })
    const turn: ActiveTurn = {
      turnId: randomUUID(),
      abort: new AbortController(),
      text: '',
      announced: false,
      done,
      finish,
      speechFinished: false,
    }
    this.active = turn
    try {
      await this.executeTurn(turn, candidate, this.deps.now())
    } catch (err) {
      this.deps.log.error({ err, interviewId: this.id }, 'interviewer turn failed')
      this.report(failureFromError(err))
    } finally {
      // A reply that did not complete must not keep speaking.
      if (turn.speech && !turn.speechFinished) turn.speech.abort()
      // No await between the last broadcast of the turn and this reset, so a message that arrives
      // right after `ai.turn_complete` finds the coordinator idle.
      this.active = undefined
      this.current = 'idle'
      turn.finish()
    }
  }

  private async executeTurn(
    turn: ActiveTurn,
    candidate: TurnRow | null,
    receivedAt: number,
  ): Promise<void> {
    const { repos, workspaces, providers, interviewFs, now } = this.deps
    const interview = repos.interviews.getById(this.id)
    if (!interview) return // deleted while the turn was starting

    const round = this.roundFor(interview)
    const problem = interview.problemId
      ? (repos.problems.getById(interview.problemId) ?? null)
      : null
    const provider = providers.get(interview.aiProviderId)
    const paths = interviewFs.ensure(this.id)
    const systemPrompt = buildInterviewerSystemPrompt({
      round,
      problem,
      customPrompt: interview.customPrompt,
      voiceActive: interview.voiceConfig.enabled,
    })

    let providerSessionId = interview.providerSessionId
    if (!providerSessionId) {
      providerSessionId = await provider.createProviderSession({
        interviewId: this.id,
        workspaceDir: paths.root,
        systemPrompt,
      })
      repos.interviews.update(this.id, { providerSessionId })
    }
    if (turn.abort.signal.aborted) return this.settleAborted(turn, null, false, null)

    // The workspace the prompt describes is a stored snapshot: the candidate turn's own, or, for
    // the opening, a fresh one. A retry therefore rebuilds the same context as the first try.
    const snapshot =
      (candidate?.snapshotId ? repos.snapshots.getById(candidate.snapshotId) : undefined) ??
      workspaces.persistSnapshot(this.id)
    const workspace = snapshotToState(snapshot, (id) => repos.executions.getById(id))

    const turnIndex = candidate ? candidate.turnIndex : repos.turns.lastIndex(this.id) + 1
    const elapsedMs = this.clock.elapsed()
    const remainingMs = Math.max(0, round.durationMs - elapsedMs)
    const fraction = elapsedFraction(elapsedMs, round.durationMs)
    const phase = resolvePhase(round.phases, fraction)
    if (phase.id !== interview.currentPhase) {
      repos.interviews.update(this.id, { currentPhase: phase.id })
    }

    const twistDue =
      !interview.twistInjected &&
      fraction >= TWIST_START_FRACTION &&
      workspace.latestExecution?.verdict !== 'Compile Error'
    const twistDirective = twistDue ? round.twistDirective(problem) : null

    // A picture goes to the AI only when it is new: the board changed since the last turn.
    const previous = loadPreviousSent(repos, this.id, turnIndex)
    const imagePath = snapshot.whiteboardImageRelpath
    const attachment =
      imagePath !== null && imagePath !== previous?.whiteboardImageRelpath
        ? await whiteboardAttachment(interviewFs, this.id, imagePath)
        : null
    if (turn.abort.signal.aborted) return this.settleAborted(turn, null, false, null)

    const userPrompt = assembleTurnPrompt({
      turnIndex,
      phase,
      elapsedMs,
      remainingMs,
      constraints: round.constraints,
      workspace,
      previous,
      trigger: candidate
        ? {
            kind: 'candidate',
            inputMode: candidate.inputMode === 'voice' ? 'voice' : 'text',
            text: candidate.contentText,
          }
        : { kind: 'session_start' },
      twistDirective,
      timeNudge: turnTimeNudge(remainingMs, round.durationMs),
      whiteboardImage: attachment === null ? null : (provider.whiteboardDelivery ?? 'inline'),
    })
    const debugPrompt = userPrompt.slice(0, MAX_DEBUG_PROMPT_CHARS)
    if (candidate) repos.turns.update(candidate.id, { assembledPromptDebug: debugPrompt })

    if (this.current === 'collecting_context') this.current = 'streaming_ai'
    turn.announced = true
    const utteranceSeq = this.utteranceSeq++
    this.deps.broadcast({
      type: 'ai.turn_start',
      turnId: turn.turnId,
      utteranceSeq,
      providerId: provider.id,
    })
    const voiceOut = interview.voiceConfig.enabled && interview.voiceConfig.ttsEnabled
    if (voiceOut && this.deps.speech) {
      turn.speech = this.deps.speech({
        turnId: turn.turnId,
        utteranceSeq,
        voice: interview.voiceConfig,
      })
    }

    const dispatchedAt = now()
    let ttftMs: number | undefined
    let completed: string | undefined
    let failure: Failure | undefined
    const events = provider.streamTurn({
      interviewId: this.id,
      providerSessionId,
      workspaceDir: paths.root,
      systemPrompt,
      userPrompt,
      ...(attachment ? { attachments: [attachment] } : {}),
      model: interview.aiModel ?? undefined,
      signal: turn.abort.signal,
    })
    const stream = events[Symbol.asyncIterator]()
    const abortWatch = watchAbort(turn.abort.signal)
    try {
      for (;;) {
        // Race the next event against the abort, so a stop is immediate even if the provider is
        // slow to end its stream.
        const pending = stream.next()
        pending.catch(() => undefined) // a late failure after an abort is not an error
        const next = await Promise.race([pending, abortWatch.aborted])
        if (next === ABORTED || next.done) break
        const event = next.value
        if (event.type === 'text_delta') {
          if (ttftMs === undefined) ttftMs = now() - dispatchedAt
          turn.text += event.delta
          turn.speech?.push(event.delta)
          this.deps.broadcast({ type: 'ai.text_delta', turnId: turn.turnId, delta: event.delta })
        } else if (event.type === 'turn_complete') {
          completed = event.fullText.trim() === '' ? turn.text : event.fullText
          break
        } else if (event.type === 'error') {
          failure = failureFromAiCode(event.code, event.message, event.recoverable)
          break
        }
      }
    } finally {
      abortWatch.dispose()
      // Lets the provider stop its process. Not awaited: a stuck stream must not hold the turn.
      void stream.return?.()?.catch(() => undefined)
    }

    const openingSnapshotId = candidate ? null : snapshot.id
    const openingDebug = candidate ? null : debugPrompt
    if (turn.abort.signal.aborted) {
      return this.settleAborted(turn, openingSnapshotId, twistDirective !== null, openingDebug)
    }
    if (failure) return this.report(failure)
    if (completed === undefined || completed.trim() === '') {
      return this.report({
        code: 'PROVIDER_FAILED',
        message: 'The interviewer ended the turn without a reply',
        recoverable: true,
      })
    }

    const speech = turn.speech
    if (speech) {
      speech.finish()
      turn.speechFinished = true
      this.lastSpeech = speech
    }
    const row = repos.turns.append({
      id: turn.turnId,
      interviewId: this.id,
      role: 'interviewer',
      inputMode: 'text',
      contentText: completed,
      snapshotId: openingSnapshotId,
      assembledPromptDebug: openingDebug,
      interrupted: false,
      metrics: { ttftMs, totalMs: now() - receivedAt, ttsFirstAudioMs: speech?.firstAudioMs },
    })
    if (speech && speech.firstAudioMs === undefined) {
      // The first sentence was still synthesizing: record its latency when it arrives.
      speech.onFirstAudio((ttsFirstAudioMs) => {
        repos.turns.update(row.id, { metrics: { ...row.metrics, ttsFirstAudioMs } })
      })
    }
    if (twistDirective !== null) repos.interviews.update(this.id, { twistInjected: true })
    this.deps.broadcast({ type: 'ai.turn_complete', turn: toTurnDto(row) })
  }

  /** The reply was stopped. Keep what was streamed so far; a stop before any text keeps nothing. */
  private settleAborted(
    turn: ActiveTurn,
    snapshotId: string | null,
    twistInjected: boolean,
    debugPrompt: string | null,
  ): void {
    if (turn.text.trim() !== '') {
      this.deps.repos.turns.append({
        id: turn.turnId,
        interviewId: this.id,
        role: 'interviewer',
        inputMode: 'text',
        contentText: turn.text,
        snapshotId,
        assembledPromptDebug: debugPrompt,
        interrupted: true,
        metrics: null,
      })
      if (twistInjected) this.deps.repos.interviews.update(this.id, { twistInjected: true })
    }
    if (turn.announced) {
      this.deps.broadcast({
        type: 'ai.turn_interrupted',
        turnId: turn.turnId,
        partialText: turn.text,
      })
    }
  }

  /** A failed turn saves no interviewer turn. The candidate turn stays, so the user can retry. */
  private report(failure: Failure): void {
    this.deps.broadcast({
      type: 'error',
      code: failure.code,
      message: failure.message,
      recoverable: failure.recoverable,
    })
  }

  // ── Clock ─────────────────────────────────────────────────────────────────

  private syncClock(): void {
    const interview = this.deps.repos.interviews.getById(this.id)
    if (!interview) {
      if (this.clock.stop()) this.stopTicking()
      return
    }
    const shouldRun = this.connections > 0 && interview.status === 'active'
    if (shouldRun && this.clock.start()) {
      this.persistClock()
      this.beginTicking(interview)
    } else if (!shouldRun && this.clock.stop()) {
      this.persistClock()
      this.stopTicking()
    }
  }

  private persistClock(): void {
    this.deps.repos.interviews.update(this.id, this.clock.checkpoint())
  }

  private beginTicking(interview: InterviewRow): void {
    const round = this.roundFor(interview)
    this.lastRemainingMs = Math.max(0, round.durationMs - this.clock.elapsed())
    this.lastTickPhase = interview.currentPhase
    this.scheduleTick()
  }

  private scheduleTick(): void {
    this.stopTicking()
    this.tickHandle = this.deps.scheduler.set(() => this.tick(), PHASE_TICK_MS)
  }

  private stopTicking(): void {
    if (this.tickHandle !== undefined) this.deps.scheduler.clear(this.tickHandle)
    this.tickHandle = undefined
  }

  private tick(): void {
    this.tickHandle = undefined
    if (!this.clock.running) return
    const interview = this.deps.repos.interviews.getById(this.id)
    if (!interview) return
    const round = this.roundFor(interview)
    const elapsedMs = this.clock.elapsed()
    const remainingMs = Math.max(0, round.durationMs - elapsedMs)
    const phase = resolvePhase(round.phases, elapsedFraction(elapsedMs, round.durationMs))

    let nudge = remainingNudge(this.lastRemainingMs, remainingMs, round.durationMs) ?? undefined
    if (phase.id !== this.lastTickPhase) {
      nudge ??= `Now: ${phase.label}`
      this.lastTickPhase = phase.id
      this.deps.repos.interviews.update(this.id, { currentPhase: phase.id })
    }
    this.lastRemainingMs = remainingMs

    this.persistClock()
    this.deps.broadcast({ type: 'phase.tick', phase: phase.id, elapsedMs, remainingMs, nudge })
    if (remainingMs === 0 && this.deps.onTimeUp) {
      // No further tick: the interview ends, and ending stops the clock.
      this.deps.onTimeUp()
      return
    }
    this.scheduleTick()
  }
}
