// Owns the per-interview coordinators and the state they share (PLAN P4.5, P4.8). The hub hands
// client messages here; the REST layer calls `dispose` when an interview is deleted; shutdown
// calls `closeAll` (this closes PLAN P3.6: no provider process outlives the server).
import {
  RoundTypeSchema,
  type EvaluationState,
  type InterviewStatus,
  type WorkspacePatch,
  type WorkspaceState,
  type WsClientMessage,
} from '@ip/shared'
import type { AiProviderRegistry } from '../ai/registry'
import { FlushBarrier } from '../context/flushBarrier'
import { LiveWorkspaceCache } from '../context/liveWorkspaceCache'
import { redactForClient } from '../context/snapshotMapper'
import type { Repositories } from '../db/repositories'
import type { Logger } from '../logger'
import { bindRound } from '../rounds/registry'
import type { InterviewFs } from '../storage/interviewFs'
import { realScheduler, type Scheduler } from '../util/scheduler'
import type { ClientContext, WsHub } from '../websocket/wsHub'
import { InterviewCoordinator } from './interviewCoordinator'
import { InterviewFinisher, type EndReason } from './interviewFinisher'

export { EndInterviewError } from './interviewFinisher'

export interface OrchestratorDeps {
  repos: Repositories
  interviewFs: InterviewFs
  providers: AiProviderRegistry
  /** Sends a message to every tab connected to the interview. */
  broadcast: WsHub['broadcast']
  /** Closes every tab connected to the interview. */
  disconnect: WsHub['closeInterview']
  log: Logger
  now?: () => number
  scheduler?: Scheduler
}

export interface Orchestrator {
  readonly workspaces: LiveWorkspaceCache
  readonly flush: FlushBarrier
  handle(ctx: ClientContext, message: WsClientMessage): Promise<void>
  /** A tab connected: counts toward the clock, and the interviewer opens if nothing was said yet. */
  connected(ctx: ClientContext, connections: number): Promise<void>
  disconnected(interviewId: string, connections: number): void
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

  return {
    workspaces,
    flush,

    async handle(ctx, message) {
      if (message.type === 'workspace.flush_ack') {
        // Late or foreign acknowledgements are dropped quietly: the barrier already moved on.
        flush.acknowledge(ctx.interviewId, message)
        return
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
        default:
          ctx.sendError('UNSUPPORTED_MESSAGE', `"${message.type}" is not available yet`)
      }
    },

    async connected(ctx, connections) {
      const coordinator = coordinatorFor(ctx)
      if (!coordinator) return
      coordinator.setConnections(connections)
      await coordinator.ensureOpened()
    },

    disconnected(interviewId, connections) {
      coordinators.get(interviewId)?.setConnections(connections)
    },

    activeStream: (interviewId) => coordinators.get(interviewId)?.activeStream(),

    workspaceForClient: (interviewId) => redactForClient(workspaces.get(interviewId)),

    endInterview: (interviewId, options) => finisher.end(interviewId, options),
    evaluationState: (interviewId) => finisher.evaluationState(interviewId),
    whenEvaluated: (interviewId) => finisher.whenIdle(interviewId),

    async dispose(interviewId) {
      await finisher.cancel(interviewId)
      const coordinator = coordinators.get(interviewId)
      coordinators.delete(interviewId)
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
      await finisher.cancel()
      const all = [...coordinators.values()]
      coordinators.clear()
      await Promise.allSettled(all.map((c) => c.shutdown()))
      await providers.closeAll()
    },
  }
}
