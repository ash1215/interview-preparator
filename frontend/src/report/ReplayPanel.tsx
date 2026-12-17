import { useMemo } from 'react'
import type { ReplaySnapshotDto, TimelineAnnotation, TurnDto } from '@ip/shared'
import { changedPaths, finalSnapshot, previousSnapshot, snapshotForTurn } from './replay'
import type { ReplayTarget } from './types'
import { WorkspaceViewer } from './WorkspaceViewer'

const ROLE_LABEL: Record<string, string> = {
  interviewer: 'Interviewer',
  candidate: 'You',
  system: 'System',
}

/**
 * The conversation on the left; click a turn to see the code and test output as they were at that
 * moment on the right (PRD §9, PLAN P7.4).
 */
export function ReplayPanel({
  interviewId,
  turns,
  snapshots,
  annotations,
  target,
  onSelect,
}: {
  interviewId?: string
  turns: readonly TurnDto[]
  snapshots: readonly ReplaySnapshotDto[]
  annotations: readonly TimelineAnnotation[]
  target: ReplayTarget
  onSelect: (target: ReplayTarget) => void
}) {
  const marks = useMemo(() => {
    const byTurn = new Map<number, TimelineAnnotation[]>()
    for (const a of annotations) byTurn.set(a.turnIndex, [...(byTurn.get(a.turnIndex) ?? []), a])
    return byTurn
  }, [annotations])

  const snapshot =
    target.kind === 'final'
      ? finalSnapshot(snapshots)
      : snapshotForTurn(turns, snapshots, target.turnIndex)
  const before = snapshot ? previousSnapshot(snapshots, snapshot) : null
  const changed = snapshot ? changedPaths(before, snapshot) : undefined

  return (
    <div className="replay">
      <div className="replay__turns" role="list" aria-label="Conversation">
        {turns.map((turn) => {
          const selected = target.kind === 'turn' && target.turnIndex === turn.turnIndex
          return (
            <div key={turn.id} role="listitem" className="replay__turn-wrap">
              <button
                type="button"
                className={`replay__turn replay__turn--${turn.role}${selected ? ' replay__turn--selected' : ''}`}
                aria-current={selected ? 'true' : undefined}
                data-testid="replay-turn"
                onClick={() => onSelect({ kind: 'turn', turnIndex: turn.turnIndex })}
              >
                <span className="replay__who">
                  {ROLE_LABEL[turn.role] ?? turn.role}
                  <span className="muted"> · turn {turn.turnIndex}</span>
                </span>
                <span className="replay__text">{turn.contentText}</span>
              </button>
              {(marks.get(turn.turnIndex) ?? []).map((a, i) => (
                <p key={i} className={`replay__mark replay__mark--${a.sentiment}`}>
                  {a.label}
                </p>
              ))}
            </div>
          )
        })}
      </div>
      <div className="replay__workspace" aria-live="polite">
        <div className="replay__bar">
          <h3>
            {target.kind === 'final' ? 'Final workspace' : `Workspace at turn ${target.turnIndex}`}
          </h3>
          <button
            type="button"
            className="button button--small"
            disabled={target.kind === 'final' && target.filePath === undefined}
            onClick={() => onSelect({ kind: 'final' })}
          >
            Show final workspace
          </button>
        </div>
        {snapshot ? (
          <WorkspaceViewer
            snapshot={snapshot}
            interviewId={interviewId}
            changed={changed}
            focus={target.kind === 'final' ? target : undefined}
          />
        ) : (
          <p className="muted">Nothing had been saved at this point of the interview.</p>
        )}
      </div>
    </div>
  )
}
