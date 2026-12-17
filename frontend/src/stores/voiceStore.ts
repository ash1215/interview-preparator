// Voice state. Voice arrives in Phase 10; the store exists now so the chat panel's selectors and
// the layout do not change then.
import { create } from 'zustand'

export type VadState = 'idle' | 'speaking' | 'thinking_hold'

interface VoiceStoreState {
  vadState: VadState
  interimTranscript: string
  ttsPlaying: boolean
  reset(): void
  setVadState(state: VadState): void
  setInterimTranscript(text: string): void
  setTtsPlaying(playing: boolean): void
}

const INITIAL = { vadState: 'idle', interimTranscript: '', ttsPlaying: false } as const

export const useVoiceStore = create<VoiceStoreState>()((set) => ({
  ...INITIAL,
  reset: () => set({ ...INITIAL }),
  setVadState: (vadState) => set({ vadState }),
  setInterimTranscript: (interimTranscript) => set({ interimTranscript }),
  setTtsPlaying: (ttsPlaying) => set({ ttsPlaying }),
}))
