// What the interviewer was last shown, rebuilt from the database (PLAN P4.3). A turn that carried
// the workspace to the AI (every candidate turn, and the interviewer's opening) stores the
// snapshot it was assembled from, so "what did the AI see last time" and "since which turn is this
// file unchanged" survive a server restart without extra state.
import type { WorkspaceState } from '@ip/shared'
import type { Repositories } from '../db/repositories'
import { snapshotToState } from './snapshotMapper'

/** How many earlier turns are scanned for "unchanged since turn N". */
const MAX_HISTORY_TURNS = 100

export interface PreviousSent {
  /** Index of the turn whose snapshot this is. */
  turnIndex: number
  state: WorkspaceState
  latestExecutionId: string | null
  /** The whiteboard picture this turn carried (or that was already current), if any. */
  whiteboardImageRelpath: string | null
  /** For each file in `state`: the earliest turn from which its content is identical. */
  sinceTurn: Readonly<Record<string, number>>
}

/** The workspace as of the latest turn before `beforeTurnIndex` that carried one, or `null`. */
export function loadPreviousSent(
  repos: Pick<Repositories, 'turns' | 'snapshots' | 'executions'>,
  interviewId: string,
  beforeTurnIndex: number,
): PreviousSent | null {
  const candidateTurns = repos.turns
    .listByInterview(interviewId)
    .filter((t) => t.snapshotId !== null && t.turnIndex < beforeTurnIndex)
    .reverse()
    .slice(0, MAX_HISTORY_TURNS)

  const [latest, ...older] = candidateTurns
  if (!latest?.snapshotId) return null
  const row = repos.snapshots.getById(latest.snapshotId)
  if (!row) return null

  const loadExecution = (id: string) => repos.executions.getById(id)
  const state = snapshotToState(row, loadExecution)

  const sinceTurn: Record<string, number> = {}
  for (const path of Object.keys(state.files)) sinceTurn[path] = latest.turnIndex
  const alive = new Set(Object.keys(state.files))
  for (const turn of older) {
    if (alive.size === 0) break
    const olderRow = turn.snapshotId ? repos.snapshots.getById(turn.snapshotId) : undefined
    if (!olderRow) break
    for (const path of [...alive]) {
      const before = Object.hasOwn(olderRow.files, path) ? olderRow.files[path] : undefined
      if (before && before.content === state.files[path]?.content) sinceTurn[path] = turn.turnIndex
      else alive.delete(path)
    }
  }

  return {
    turnIndex: latest.turnIndex,
    state,
    latestExecutionId: row.latestExecutionId,
    whiteboardImageRelpath: row.whiteboardImageRelpath,
    sinceTurn,
  }
}
