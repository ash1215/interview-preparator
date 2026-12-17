// The candidate's workspace as the server last reported it. In this phase it is shown read-only
// (a placeholder for the editor); Phase 6 adds the editor, which writes through `workspace.sync`.
import { create } from 'zustand'
import type { WorkspaceState } from '@ip/shared'

interface WorkspaceStoreState {
  workspace: WorkspaceState | null
  reset(): void
  setWorkspace(workspace: WorkspaceState): void
}

export const useWorkspaceStore = create<WorkspaceStoreState>()((set) => ({
  workspace: null,
  reset: () => set({ workspace: null }),
  setWorkspace: (workspace) => set({ workspace }),
}))
