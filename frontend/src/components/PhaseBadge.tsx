import { humanizeKey } from './schemaForm'
import { useSessionStore } from '../stores/sessionStore'

/** The current phase of the round and, when there is one, the latest time warning. */
export function PhaseBadge() {
  const phase = useSessionStore((s) => s.phase)
  const nudge = useSessionStore((s) => s.nudge)
  if (!phase) return null
  return (
    <span className="phase" role="status" aria-label="Current phase">
      <span className="phase__name">{humanizeKey(phase)}</span>
      {nudge && <span className="phase__nudge">{nudge}</span>}
    </span>
  )
}
