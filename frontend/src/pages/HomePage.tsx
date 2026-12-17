import type { InterviewDto } from '@ip/shared'
import { CapabilityBanner } from '../components/CapabilityBanner'
import { Link } from '../components/Link'
import { RoundConfigurator } from '../components/RoundConfigurator'
import { humanizeKey } from '../components/schemaForm'
import { formatDateTime, roundLabel } from '../lib/format'
import { interviewPath, navigate } from '../router'
import {
  useBlueprints,
  useCapabilities,
  useDeleteInterview,
  useInterviews,
} from '../services/queries'

function HistoryList() {
  const interviews = useInterviews()
  const remove = useDeleteInterview()

  function confirmDelete(interview: InterviewDto): void {
    const ok = window.confirm(
      `Delete this ${roundLabel(interview.roundType)} interview and its conversation? This cannot be undone.`,
    )
    if (ok) remove.mutate(interview.id)
  }

  return (
    <section className="card history" aria-label="Past interviews">
      <h2>Your interviews</h2>
      {interviews.isPending && <p className="muted">Loading…</p>}
      {interviews.isError && (
        <p className="field__error" role="alert">
          Could not load interviews: {interviews.error.message}
        </p>
      )}
      {interviews.isSuccess && interviews.data.length === 0 && (
        <p className="muted">No interviews yet. Start one on the left.</p>
      )}
      {interviews.isSuccess && interviews.data.length > 0 && (
        <ul className="history__list">
          {interviews.data.map((interview) => (
            <li key={interview.id} className="history__item">
              <div>
                <Link to={interviewPath(interview.id)}>{roundLabel(interview.roundType)}</Link>
                <span className="muted">
                  {' '}
                  · {humanizeKey(interview.status)} · {formatDateTime(interview.createdAt)}
                </span>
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

export function HomePage() {
  const blueprints = useBlueprints()
  const capabilities = useCapabilities()

  return (
    <main className="page">
      <header className="page__header">
        <h1>Interview Preparator</h1>
        <p className="muted">
          Practise DSA, low-level and high-level design with an AI interviewer.
        </p>
      </header>

      <CapabilityBanner />

      <div className="home">
        {blueprints.isPending && <p className="muted">Loading rounds…</p>}
        {blueprints.isError && (
          <p className="field__error" role="alert">
            Could not load the round types: {blueprints.error.message}
          </p>
        )}
        {blueprints.isSuccess && (
          <RoundConfigurator
            blueprints={blueprints.data}
            capabilities={capabilities.data}
            onCreated={(id) => navigate(interviewPath(id))}
          />
        )}
        <HistoryList />
      </div>
    </main>
  )
}
