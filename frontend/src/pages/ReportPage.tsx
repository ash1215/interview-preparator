// The report of one interview: scorecard, then the replay of the conversation and the code
// (PLAN P7.3, P7.4). While the scorecard is being written the page waits and polls; if writing it
// failed, the page offers another try.
import { useRef, useState } from 'react'
import { Link } from '../components/Link'
import { ThemePicker } from '../components/ThemePicker'
import { formatDateTime, roundLabel } from '../lib/format'
import { interviewPath } from '../router'
import { ApiError } from '../services/api'
import { useInterviewDetail, useReplay, useRetryEvaluation } from '../services/queries'
import { ReplayPanel } from '../report/ReplayPanel'
import { ScorecardView } from '../report/ScorecardView'
import type { ReplayTarget } from '../report/types'

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="page report">
      <header className="page__header page__header--bar">
        <Link to="/">← All interviews</Link>
        <ThemePicker />
      </header>
      {children}
    </main>
  )
}

export function ReportPage({ interviewId, pollMs }: { interviewId: string; pollMs?: number }) {
  const detail = useInterviewDetail(interviewId, pollMs)
  const retry = useRetryEvaluation(interviewId)
  const completed = detail.data?.interview.status === 'completed'
  const replay = useReplay(interviewId, completed)
  const [target, setTarget] = useState<ReplayTarget>({ kind: 'final' })
  const replayRef = useRef<HTMLElement>(null)

  function jump(next: ReplayTarget): void {
    setTarget(next)
    // Someone who asked their system for less motion gets an instant jump, not a glide.
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    replayRef.current?.scrollIntoView?.({
      behavior: reduceMotion ? 'auto' : 'smooth',
      block: 'start',
    })
  }

  if (detail.isPending) {
    return (
      <Shell>
        <p className="muted">Loading the report…</p>
      </Shell>
    )
  }
  if (detail.isError) {
    const notFound = detail.error instanceof ApiError && detail.error.status === 404
    return (
      <Shell>
        <p role="alert">
          {notFound
            ? 'That interview does not exist. It may have been deleted.'
            : `Could not load the report: ${detail.error.message}`}
        </p>
      </Shell>
    )
  }

  const { interview, turns, evaluation, evaluationState, problemTitle } = detail.data
  const title = (
    <header className="report__title">
      <h1>{roundLabel(interview.roundType)}</h1>
      <p className="muted">
        {problemTitle ? `${problemTitle} · ` : ''}
        {formatDateTime(interview.createdAt)} · {Math.round(interview.elapsedActiveMs / 60_000)} min
        of interview time · {interview.aiProviderId}
      </p>
    </header>
  )

  if (interview.status === 'active' || interview.status === 'paused') {
    return (
      <Shell>
        {title}
        <p>This interview is still in progress, so it has no report yet.</p>
        <Link to={interviewPath(interview.id)}>Back to the interview</Link>
      </Shell>
    )
  }
  if (interview.status === 'abandoned') {
    return (
      <Shell>
        {title}
        <p>
          This interview ended before you said anything, so there is nothing to score and no report.
        </p>
      </Shell>
    )
  }

  if (!evaluation) {
    const failed = evaluationState.state === 'failed'
    return (
      <Shell>
        {title}
        {failed ? (
          <section className="card" role="alert">
            <h2>The scorecard could not be written</h2>
            <p>{evaluationState.message}</p>
            <button
              type="button"
              className="button button--primary"
              disabled={retry.isPending}
              onClick={() => retry.mutate()}
            >
              {retry.isPending ? 'Starting…' : 'Try again'}
            </button>
            {retry.isError && (
              <p className="field__error" role="alert">
                Could not start it again: {retry.error.message}
              </p>
            )}
          </section>
        ) : (
          <section className="card" role="status" aria-live="polite">
            <h2>Writing your scorecard…</h2>
            <p className="muted">
              The interviewer is reviewing the conversation, your code and your test runs. This
              takes a minute or two. You can leave this page; the report will be here when it is
              done.
            </p>
          </section>
        )}
      </Shell>
    )
  }

  return (
    <Shell>
      {title}
      <ScorecardView scorecard={evaluation} onJump={jump} />
      <section className="card" aria-labelledby="replay-title" ref={replayRef}>
        <h2 id="replay-title">Replay</h2>
        <p className="muted">
          {interview.roundType === 'hld'
            ? 'Click a turn to see the whiteboard and notes at that moment.'
            : 'Click a turn to see your code and test results at that moment.'}
        </p>
        {replay.isPending && <p className="muted">Loading the replay…</p>}
        {replay.isError && (
          <p className="field__error" role="alert">
            Could not load the replay: {replay.error.message}
          </p>
        )}
        {replay.isSuccess && (
          <ReplayPanel
            interviewId={interviewId}
            turns={turns}
            snapshots={replay.data.snapshots}
            annotations={evaluation.timeline}
            target={target}
            onSelect={setTarget}
          />
        )}
      </section>
    </Shell>
  )
}
