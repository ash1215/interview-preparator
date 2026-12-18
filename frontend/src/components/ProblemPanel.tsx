import type { ProblemDto } from '@ip/shared'
import { humanizeOption } from './schemaForm'
import { Markdown } from './Markdown'

export type ProblemView =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'problem'; problem: ProblemDto }
  | { kind: 'custom'; markdown: string }
  | { kind: 'none' }

/** The statement the candidate works from. The interviewer's notes never reach the browser. */
export function ProblemPanel({ view }: { view: ProblemView }) {
  return (
    <section className="problem" aria-label="Problem" tabIndex={0}>
      {view.kind === 'loading' && <p className="muted">Loading the problem…</p>}
      {view.kind === 'error' && <p role="alert">Could not load the problem: {view.message}</p>}
      {view.kind === 'none' && (
        <>
          <h2>Problem</h2>
          <p className="muted">The interviewer will present the problem in the chat.</p>
        </>
      )}
      {view.kind === 'custom' && (
        <>
          <h2>Problem</h2>
          <Markdown>{view.markdown}</Markdown>
        </>
      )}
      {view.kind === 'problem' && (
        <>
          <h2>{view.problem.title}</h2>
          <p className="problem__tags">
            <span className={`badge badge--${view.problem.difficulty}`}>
              {humanizeOption(view.problem.difficulty)}
            </span>
            {view.problem.topics.map((topic) => (
              <span key={topic} className="badge">
                {humanizeOption(topic)}
              </span>
            ))}
          </p>
          <Markdown>{view.problem.promptMarkdown}</Markdown>
        </>
      )}
    </section>
  )
}
