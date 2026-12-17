// The workspace as the server last reported it, plus the result of the latest code run. The code
// editor keeps the live text itself (it is uncontrolled) and sends it through `workspace.sync`; this
// store is only where the editor starts from and where the console reads the last run.
import { create } from 'zustand'
import type { ExecutionResult, WorkspaceState } from '@ip/shared'

interface WorkspaceStoreState {
  workspace: WorkspaceState | null
  reset(): void
  setWorkspace(workspace: WorkspaceState): void
  setLatestExecution(execution: ExecutionResult): void
}

export const useWorkspaceStore = create<WorkspaceStoreState>()((set) => ({
  workspace: null,
  reset: () => set({ workspace: null }),
  setWorkspace: (workspace) => set({ workspace }),
  setLatestExecution: (execution) =>
    set((state) =>
      state.workspace ? { workspace: { ...state.workspace, latestExecution: execution } } : state,
    ),
}))
