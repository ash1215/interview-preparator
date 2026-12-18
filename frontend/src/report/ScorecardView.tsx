import type { Evidence, InterviewScorecard } from '@ip/shared'
import { Markdown } from '../components/Markdown'
import { DimensionRadar } from './DimensionRadar'
import { HIRE_SIGNAL_LABELS, signalTone } from './labels'
import { evidencePlace, evidenceTarget, type ReplayTarget } from './types'

function EvidenceList({
  evidence,
  onJump,
}: {
  evidence: readonly Evidence[]
  onJump: (target: ReplayTarget) => void
}) {
  if (evidence.length === 0) return null
  return (
    <ul className="evidence">
      {evidence.map((item, i) => {
        const target = evidenceTarget(item)
        const place = evidencePlace(item)
        return (
          <li key={i} className="evidence__item">
            <blockquote>{item.quote}</blockquote>
            {target && place && (
              <button
                type="button"
                className="button button--small button--link"
                onClick={() => onJump(target)}
                aria-label={`Show ${place} in the replay`}
              >
                {place}
              </button>
            )}
          </li>
        )
      })}
    </ul>
  )
}

function ScoreMeter({ score }: { score: number }) {
  return (
    <span className="meter" role="img" aria-label={`${score} out of 5`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <span key={n} className={`meter__cell${n <= score ? ' meter__cell--on' : ''}`} />
      ))}
    </span>
  )
}

export function ScorecardView({
  scorecard,
  onJump,
}: {
  scorecard: InterviewScorecard
  onJump: (target: ReplayTarget) => void
}) {
  const tone = signalTone(scorecard.hireSignal)
  return (
    <div className="scorecard">
      <section className="card scorecard__headline" aria-label="Result">
        <div className={`signal signal--${tone}`} data-testid="hire-signal">
          {HIRE_SIGNAL_LABELS[scorecard.hireSignal]}
        </div>
        <div
          className="scorecard__score"
          role="img"
          aria-label={`Overall score ${scorecard.overallScore} out of 100`}
        >
          <strong>{scorecard.overallScore}</strong>
          <span className="muted"> / 100</span>
        </div>
        <p className="scorecard__summary">{scorecard.executiveSummary}</p>
      </section>

      <section className="card" aria-labelledby="dimensions-title">
        <h2 id="dimensions-title">Dimensions</h2>
        <div className="scorecard__dimensions">
          <DimensionRadar dimensions={scorecard.dimensions} />
          <ul className="dimension-list">
            {scorecard.dimensions.map((d) => (
              <li key={d.id} className="dimension" data-testid="dimension">
                <header className="dimension__head">
                  <h3>{d.label}</h3>
                  <ScoreMeter score={d.score} />
                </header>
                <p>{d.rationale}</p>
                <EvidenceList evidence={d.evidence} onJump={onJump} />
              </li>
            ))}
          </ul>
        </div>
      </section>

      <div className="scorecard__columns">
        <section className="card" aria-labelledby="strengths-title">
          <h2 id="strengths-title">Strengths</h2>
          {scorecard.strengths.length === 0 ? (
            <p className="muted">Nothing stood out.</p>
          ) : (
            <ul>
              {scorecard.strengths.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ul>
          )}
        </section>

        <section className="card" aria-labelledby="improvements-title">
          <h2 id="improvements-title">What to improve</h2>
          {scorecard.improvements.length === 0 ? (
            <p className="muted">No specific improvements.</p>
          ) : (
            <ol className="improvements">
              {scorecard.improvements.map((item, i) => (
                <li key={i}>
                  <h3>{item.title}</h3>
                  <p>{item.detail}</p>
                  {item.evidence && <EvidenceList evidence={[item.evidence]} onJump={onJump} />}
                  {item.suggestedRewrite && (
                    <pre
                      className="code-block"
                      role="group"
                      tabIndex={0}
                      aria-label="Suggested rewrite"
                    >
                      {item.suggestedRewrite}
                    </pre>
                  )}
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>

      <section className="card" aria-labelledby="reference-title">
        <h2 id="reference-title">Reference solution</h2>
        <Markdown>{scorecard.referenceSolutionMarkdown}</Markdown>
      </section>
    </div>
  )
}
