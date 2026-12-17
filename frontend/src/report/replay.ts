// Which stored workspace state belongs to a point in the conversation (PLAN P7.4). A candidate's
// turn is stored with the workspace as it was when they sent it. The interviewer's reply that
// follows was written against that same state, so it shows the same snapshot.
import type { ReplaySnapshotDto, TurnDto } from '@ip/shared'

/** The snapshot a viewer should show for this turn, or `null` before anything was stored. */
export function snapshotForTurn(
  turns: readonly TurnDto[],
  snapshots: readonly ReplaySnapshotDto[],
  turnIndex: number,
): ReplaySnapshotDto | null {
  const byId = new Map(snapshots.map((s) => [s.id, s]))
  const ordered = [...turns].sort((a, b) => a.turnIndex - b.turnIndex)
  for (let i = ordered.length - 1; i >= 0; i -= 1) {
    const turn = ordered[i]
    if (!turn || turn.turnIndex > turnIndex || !turn.snapshotId) continue
    const snapshot = byId.get(turn.snapshotId)
    if (snapshot) return snapshot
  }
  return null
}

/** The workspace at the end of the interview. */
export function finalSnapshot(snapshots: readonly ReplaySnapshotDto[]): ReplaySnapshotDto | null {
  return snapshots[snapshots.length - 1] ?? null
}

/** Paths whose content differs from the previous snapshot, for marking changes in the file tabs. */
export function changedPaths(
  previous: ReplaySnapshotDto | null,
  current: ReplaySnapshotDto,
): Set<string> {
  const changed = new Set<string>()
  for (const [path, file] of Object.entries(current.state.files)) {
    if (previous?.state.files[path]?.content !== file.content) changed.add(path)
  }
  return changed
}

/** The snapshot stored just before this one, if any. */
export function previousSnapshot(
  snapshots: readonly ReplaySnapshotDto[],
  current: ReplaySnapshotDto,
): ReplaySnapshotDto | null {
  const i = snapshots.findIndex((s) => s.id === current.id)
  return i > 0 ? (snapshots[i - 1] ?? null) : null
}
