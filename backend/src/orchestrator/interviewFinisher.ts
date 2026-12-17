// Ends interviews and produces their scorecards (PLAN P7.2).
//
//   active | paused -> evaluating -> completed          (the candidate ended it, or time ran out)
//   active | paused -> abandoned                         (nothing was said by the candidate)
//   evaluating -> evaluating                             (ended again: a failed run is started again)
//
// The status changes before any `await`, so two requests to end the same interview cannot both
// start an evaluation. A failed evaluation leaves the interview `evaluating` with the reason kept
// in memory; the report page offers "try again", which is another end request.
import type { EvaluationState, InterviewStatus, WorkspacePatch, WsServerMessage } from '@ip/shared'
import type { AiProviderRegistry } from '../ai/registry'
import type { LiveWorkspaceCache } from '../context/liveWorkspaceCache'
import type { Repositories } from '../db/repositories'
import type { InterviewRow } from '../db/schema'
import type { Logger } from '../logger'
import type { InterviewFs } from '../storage/interviewFs'
import { EvaluationError, evaluateInterview } from './evaluator'

export interface FinisherDeps {
  repos: Repositories
  interviewFs: InterviewFs
  providers: AiProviderRegistry
  workspaces: LiveWorkspaceCache
  /** Sends to every tab connected to the interview. */
  broadcast: (interviewId: string, message: WsServerMessage) => void
  /** Stops the AI turn in flight, the clock and the phase timer of the interview. */
  settle: (interviewId: string) => Promise<void>
  log: Logger
  now: () => number
}

export type EndReason = 'candidate' | 'time_up'

export class EndInterviewError extends Error {
  constructor(
    readonly kind: 'not_found' | 'not_endable' | 'bad_patch',
    message: string,
  ) {
    super(message)
    this.name = 'EndInterviewError'
  }
}

const UNFINISHED_MESSAGE =
  'The evaluation was interrupted before it finished. Try again to generate the scorecard.'

export class InterviewFinisher {
  /** Evaluations in progress. */
  private readonly runs = new Map<string, { abort: AbortController; done: Promise<void> }>()
  private readonly failures = new Map<string, string>()

  constructor(private readonly deps: FinisherDeps) {}

  /**
   * Ends the interview if it is still running and starts its evaluation. Safe to call again:
   * a finished interview is left alone and an evaluation already running is not started twice.
   * `patch` is the candidate's last edits, applied first so the scorecard sees their final code.
   */
  end(
    interviewId: string,
    options: { patch?: WorkspacePatch; reason?: EndReason } = {},
  ): { status: InterviewStatus; evaluation: EvaluationState } {
    const { repos, workspaces } = this.deps
    const interview = repos.interviews.getById(interviewId)
    if (!interview) throw new EndInterviewError('not_found', 'Interview not found')

    switch (interview.status) {
      case 'completed':
      case 'abandoned':
        return this.snapshot(interview)
      case 'evaluating':
        if (!this.runs.has(interviewId)) this.start(interviewId)
        return this.snapshot(interview)
      case 'active':
      case 'paused':
        break
      default:
        throw new EndInterviewError(
          'not_endable',
          `A ${interview.status} interview cannot be ended`,
        )
    }

    if (options.patch) {
      try {
        workspaces.applyPatch(interviewId, options.patch)
      } catch (err) {
        throw new EndInterviewError(
          'bad_patch',
          err instanceof Error ? err.message : 'The workspace update was not valid',
        )
      }
    }

    const spoke = repos.turns.listByInterview(interviewId).some((t) => t.role === 'candidate')
    if (!spoke) {
      this.finish(interviewId, 'abandoned')
      void this.deps
        .settle(interviewId)
        .then(() => this.disposeProvider(interview))
        .catch((err: unknown) => this.deps.log.warn({ err, interviewId }, 'cleanup failed'))
      return { status: 'abandoned', evaluation: { state: 'none' } }
    }

    repos.interviews.update(interviewId, { status: 'evaluating' })
    this.deps.broadcast(interviewId, { type: 'interview.status', status: 'evaluating' })
    this.deps.log.info({ interviewId, reason: options.reason ?? 'candidate' }, 'interview ended')
    this.start(interviewId)
    return { status: 'evaluating', evaluation: { state: 'running' } }
  }

  /** What the report page shows while the scorecard is being made, and after. */
  evaluationState(interviewId: string): EvaluationState {
    const interview = this.deps.repos.interviews.getById(interviewId)
    if (!interview) return { state: 'none' }
    return this.snapshot(interview).evaluation
  }

  /** Stops evaluations for one interview (it is being deleted), or for all of them (shutdown). */
  async cancel(interviewId?: string): Promise<void> {
    const entries = [...this.runs.entries()].filter(
      ([id]) => interviewId === undefined || id === interviewId,
    )
    for (const [, run] of entries) run.abort.abort()
    await Promise.allSettled(entries.map(([, run]) => run.done))
    if (interviewId !== undefined) this.failures.delete(interviewId)
  }

  /** Resolves when the evaluation of this interview has finished. For tests. */
  async whenIdle(interviewId: string): Promise<void> {
    await this.runs.get(interviewId)?.done
  }

  // ── Internals ─────────────────────────────────────────────────────────────

  private snapshot(interview: InterviewRow): {
    status: InterviewStatus
    evaluation: EvaluationState
  } {
    const { status } = interview
    if (status === 'completed') {
      const ready = this.deps.repos.evaluations.get(interview.id) !== undefined
      return { status, evaluation: ready ? { state: 'ready' } : { state: 'none' } }
    }
    if (status === 'evaluating') {
      if (this.runs.has(interview.id)) return { status, evaluation: { state: 'running' } }
      return {
        status,
        evaluation: {
          state: 'failed',
          message: this.failures.get(interview.id) ?? UNFINISHED_MESSAGE,
        },
      }
    }
    return { status, evaluation: { state: 'none' } }
  }

  private finish(interviewId: string, status: 'completed' | 'abandoned'): void {
    this.deps.repos.interviews.update(interviewId, { status, completedAt: this.deps.now() })
    this.deps.broadcast(interviewId, { type: 'interview.status', status })
  }

  private start(interviewId: string): void {
    this.failures.delete(interviewId)
    const abort = new AbortController()
    // Registered before the first await, which is what makes a second `end` a no-op.
    const done = this.run(interviewId, abort.signal).finally(() => this.runs.delete(interviewId))
    this.runs.set(interviewId, { abort, done })
  }

  private async run(interviewId: string, signal: AbortSignal): Promise<void> {
    const { repos, workspaces, log } = this.deps
    try {
      // The turn in flight ends and the clock stops first, so the scorecard sees a finished interview.
      await this.deps.settle(interviewId)
      if (signal.aborted) return
      workspaces.persistSnapshot(interviewId)

      const scorecard = await evaluateInterview(
        {
          repos,
          providers: this.deps.providers,
          interviewFs: this.deps.interviewFs,
          log,
          now: this.deps.now,
        },
        interviewId,
        signal,
      )
      if (signal.aborted) return
      repos.evaluations.upsert(interviewId, scorecard)
      this.finish(interviewId, 'completed')
      log.info({ interviewId, hireSignal: scorecard.hireSignal }, 'scorecard ready')

      const interview = repos.interviews.getById(interviewId)
      if (interview) await this.disposeProvider(interview)
    } catch (err) {
      if (signal.aborted) return
      const message =
        err instanceof EvaluationError
          ? err.message
          : 'The evaluation failed unexpectedly. Try again.'
      this.failures.set(interviewId, message)
      log.error({ err, interviewId }, 'evaluation failed')
      this.deps.broadcast(interviewId, {
        type: 'error',
        code: 'EVALUATION_FAILED',
        message,
        recoverable: true,
      })
    }
  }

  private async disposeProvider(interview: InterviewRow): Promise<void> {
    const { providers, interviewFs, log } = this.deps
    if (!providers.has(interview.aiProviderId)) return
    try {
      await providers
        .get(interview.aiProviderId)
        .disposeSession(interview.id, interviewFs.paths(interview.id).root)
    } catch (err) {
      log.warn({ err, interviewId: interview.id }, 'provider session cleanup failed')
    }
  }
}
