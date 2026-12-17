// Past interviews with filters by round type, hire signal and date (PLAN P7.5).
import { useState } from 'react'
import {
  HIRE_SIGNALS,
  ROUND_TYPES,
  type HireSignal,
  type InterviewSummaryDto,
  type RoundType,
} from '@ip/shared'
import { formatDateTime, roundLabel } from '../lib/format'
import { HIRE_SIGNAL_LABELS, signalTone } from '../report/labels'
import { interviewPath, reportPath } from '../router'
import type { ListInterviewsParams } from '../services/api'
import { useDeleteInterview, useInterviews } from '../services/queries'
import { Link } from './Link'
import { humanizeKey } from './schemaForm'

const DAY_MS = 24 * 60 * 60 * 1000

/** Start of the local day for a `yyyy-mm-dd` value from a date input. */
function startOfDay(value: string): number | undefined {
  if (value === '') return undefined
  const time = new Date(`${value}T00:00:00`).getTime()
  return Number.isNaN(time) ? undefined : time
}

/** A running interview opens the interview screen; everything else opens its report. */
function destination(interview: InterviewSummaryDto): string {
  return interview.status === 'active' || interview.status === 'paused'
    ? interviewPath(interview.id)
    : reportPath(interview.id)
}

function Outcome({ interview }: { interview: InterviewSummaryDto }) {
  if (interview.hireSignal) {
    return (
      <span className={`signal signal--small signal--${signalTone(interview.hireSignal)}`}>
        {HIRE_SIGNAL_LABELS[interview.hireSignal]}
        {interview.overallScore !== null ? ` · ${interview.overallScore}` : ''}
      </span>
    )
  }
  return <span className="muted">{humanizeKey(interview.status)}</span>
}

export function HistoryList() {
  const [roundType, setRoundType] = useState<RoundType | ''>('')
  const [signal, setSignal] = useState<HireSignal | ''>('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')

  const fromTime = startOfDay(from)
  const toDay = startOfDay(to)
  const params: ListInterviewsParams = {
    roundType: roundType || undefined,
    hireSignal: signal || undefined,
    from: fromTime,
    // The end date is included: the filter is "before the start of the next day".
    to: toDay === undefined ? undefined : toDay + DAY_MS,
  }
  const filtered = Object.values(params).some((v) => v !== undefined)

  const interviews = useInterviews(params)
  const remove = useDeleteInterview()

  function confirmDelete(interview: InterviewSummaryDto): void {
    const ok = window.confirm(
      `Delete this ${roundLabel(interview.roundType)} interview and its conversation? This cannot be undone.`,
    )
    if (ok) remove.mutate(interview.id)
  }

  return (
    <section className="card history" aria-label="Past interviews">
      <h2>Your interviews</h2>
      <div className="history__filters" role="group" aria-label="Filters">
        <label>
          Round
          <select
            value={roundType}
            onChange={(e) => setRoundType(e.target.value as RoundType | '')}
          >
            <option value="">All rounds</option>
            {ROUND_TYPES.map((type) => (
              <option key={type} value={type}>
                {roundLabel(type)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Result
          <select value={signal} onChange={(e) => setSignal(e.target.value as HireSignal | '')}>
            <option value="">Any result</option>
            {HIRE_SIGNALS.map((value) => (
              <option key={value} value={value}>
                {HIRE_SIGNAL_LABELS[value]}
              </option>
            ))}
          </select>
        </label>
        <label>
          From
          <input
            type="date"
            value={from}
            max={to || undefined}
            onChange={(e) => setFrom(e.target.value)}
          />
        </label>
        <label>
          To
          <input
            type="date"
            value={to}
            min={from || undefined}
            onChange={(e) => setTo(e.target.value)}
          />
        </label>
        {filtered && (
          <button
            type="button"
            className="button button--small"
            onClick={() => {
              setRoundType('')
              setSignal('')
              setFrom('')
              setTo('')
            }}
          >
            Clear filters
          </button>
        )}
      </div>

      {interviews.isPending && <p className="muted">Loading…</p>}
      {interviews.isError && (
        <p className="field__error" role="alert">
          Could not load interviews: {interviews.error.message}
        </p>
      )}
      {interviews.isSuccess && interviews.data.length === 0 && (
        <p className="muted">
          {filtered
            ? 'No interviews match these filters.'
            : 'No interviews yet. Start one on the left.'}
        </p>
      )}
      {interviews.isSuccess && interviews.data.length > 0 && (
        <ul className="history__list">
          {interviews.data.map((interview) => (
            <li key={interview.id} className="history__item">
              <div>
                <Link to={destination(interview)}>{roundLabel(interview.roundType)}</Link>
                <span className="muted">
                  {interview.problemTitle ? ` · ${interview.problemTitle}` : ''} ·{' '}
                  {formatDateTime(interview.createdAt)} ·{' '}
                </span>
                <Outcome interview={interview} />
              </div>
              <button
                type="button"
                className="button button--small"
                onClick={() => confirmDelete(interview)}
                disabled={remove.isPending}
                aria-label={`Delete ${roundLabel(interview.roundType)} interview from ${formatDateTime(interview.createdAt)}`}
              >
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}
      {remove.isError && (
        <p className="field__error" role="alert">
          Could not delete: {remove.error.message}
        </p>
      )}
    </section>
  )
}
