// In-memory, per-interview workspace (DESIGN §7.1, PLAN P4.2). `workspace.sync` patches land here
// (Tier 1). A snapshot row is written only when a turn is committed, so the database holds one
// row per turn and not one per keystroke.
import type { ExecutionResult, WorkspacePatch, WorkspaceState } from '@ip/shared'
import type { Repositories } from '../db/repositories'
import type { SnapshotRow } from '../db/schema'
import { snapshotToState } from './snapshotMapper'
import { applyWorkspacePatch, type MergeResult } from './workspaceMerge'

export interface LiveWorkspaceCacheDeps {
  repos: Pick<Repositories, 'snapshots' | 'executions'>
  /** State for an interview with no snapshot yet: the round's starter workspace. */
  initialState: (interviewId: string) => WorkspaceState
}

export class LiveWorkspaceCache {
  private readonly states = new Map<string, WorkspaceState>()
  /** The latest whiteboard picture of each interview and the scene version it shows. */
  private readonly images = new Map<string, { relpath: string; sceneVersion: number | null }>()

  constructor(private readonly deps: LiveWorkspaceCacheDeps) {}

  /** The current state. Treat it as read-only: every change produces a new object. */
  get(interviewId: string): WorkspaceState {
    let state = this.states.get(interviewId)
    if (!state) {
      const { repos } = this.deps
      const latest = repos.snapshots.getLatest(interviewId)
      state = latest
        ? snapshotToState(latest, (id) => repos.executions.getById(id))
        : this.deps.initialState(interviewId)
      this.states.set(interviewId, state)
      if (latest?.whiteboardImageRelpath) {
        this.images.set(interviewId, {
          relpath: latest.whiteboardImageRelpath,
          sceneVersion: latest.whiteboardSceneVersion,
        })
      }
    }
    return state
  }

  /** Throws `WorkspacePatchError` for a patch that breaks a limit. Nothing changes then. */
  applyPatch(interviewId: string, patch: WorkspacePatch): MergeResult {
    const result = applyWorkspacePatch(this.get(interviewId), patch)
    if (result.changed) this.states.set(interviewId, result.state)
    return result
  }

  /** Records the result of a code run as part of the workspace. */
  setLatestExecution(interviewId: string, execution: ExecutionResult): WorkspaceState {
    const current = this.get(interviewId)
    if (current.latestExecution?.id === execution.id) return current
    const next = { ...current, latestExecution: execution, revision: current.revision + 1 }
    this.states.set(interviewId, next)
    return next
  }

  /**
   * Records that `relpath` is a picture of the whiteboard as it is now. The revision moves on, so
   * the next snapshot (a new row) is the one that carries the picture.
   */
  setWhiteboardImage(interviewId: string, relpath: string): void {
    const current = this.get(interviewId)
    const known = this.images.get(interviewId)
    if (known?.relpath === relpath && known.sceneVersion === current.whiteboardSceneVersion) return
    this.images.set(interviewId, { relpath, sceneVersion: current.whiteboardSceneVersion })
    this.states.set(interviewId, { ...current, revision: current.revision + 1 })
  }

  /** The picture of the current scene, or `null` when there is none or the board has changed since. */
  currentWhiteboardImage(interviewId: string): string | null {
    const state = this.get(interviewId)
    const image = this.images.get(interviewId)
    if (!image || !state.whiteboardElements || state.whiteboardElements.length === 0) return null
    return image.sceneVersion === state.whiteboardSceneVersion ? image.relpath : null
  }

  /**
   * Writes the current state as a snapshot, once per revision. Returns the existing row when this
   * revision is already stored, so two turns on an unchanged workspace share one snapshot.
   */
  persistSnapshot(interviewId: string): SnapshotRow {
    const { repos } = this.deps
    const state = this.get(interviewId)
    const existing = repos.snapshots.getByRevision(interviewId, state.revision)
    if (existing) return existing
    // The snapshot's execution reference is a foreign key: only point at runs that were stored.
    const execution = state.latestExecution
    const executionId = execution && repos.executions.getById(execution.id) ? execution.id : null
    return repos.snapshots.create({
      interviewId,
      revision: state.revision,
      files: state.files,
      activeFilePath: state.activeFilePath,
      cursorLine: state.cursorLine,
      umlMermaid: state.umlMermaid,
      whiteboardElements: state.whiteboardElements,
      whiteboardSceneVersion: state.whiteboardSceneVersion,
      whiteboardTopologyText: state.whiteboardTopologyText,
      whiteboardImageRelpath: this.currentWhiteboardImage(interviewId),
      notes: state.notes,
      latestExecutionId: executionId,
    })
  }

  /** Drops the in-memory state, for example when the interview is deleted. */
  forget(interviewId: string): void {
    this.states.delete(interviewId)
    this.images.delete(interviewId)
  }
}
