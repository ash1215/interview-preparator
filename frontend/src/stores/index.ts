import { useChatStreamStore } from './chatStreamStore'
import { useSessionStore } from './sessionStore'
import { useVoiceStore } from './voiceStore'
import { useWorkspaceStore } from './workspaceStore'

/** Clears everything that belongs to one interview. Called when the interview page opens or closes. */
export function resetInterviewStores(): void {
  useChatStreamStore.getState().reset()
  useSessionStore.getState().reset()
  useWorkspaceStore.getState().reset()
  useVoiceStore.getState().reset()
}
