// Voice state (PLAN P10.15, P10.16). `config` mirrors the interview's saved voice settings; the rest
// is live state from the microphone, the server's voice events, and playback.
import { create } from 'zustand'
import { VoiceSessionConfigSchema, type VoiceSessionConfig } from '@ip/shared'

export type VadState = 'idle' | 'speaking' | 'thinking_hold'
export type MicStatus = 'off' | 'starting' | 'on' | 'error'
/** Where speech is handled: the local servers (whisper.cpp, Kokoro) or the browser. */
export type SpeechPath = 'server' | 'browser'

/** Time from the end of the candidate's speech to the first audio of the reply (the gate metric). */
export interface ReplyAudioTiming {
  turnSeq: number
  ms: number
}

interface VoiceStoreState {
  config: VoiceSessionConfig
  micStatus: MicStatus
  micError: string | null
  micLabel: string
  /** The chosen input device; empty for the browser default. Applies the next time voice is turned on. */
  deviceId: string
  vadState: VadState
  interimTranscript: string
  ttsPlaying: boolean
  pttHeld: boolean
  replyAudio: ReplyAudioTiming | null
  speechInput: SpeechPath
  speechOutput: SpeechPath
  /** A short, actionable message about voice (a fallback taken, a service that is down). */
  notice: string | null
  setConfig(config: VoiceSessionConfig): void
  patchConfig(patch: Partial<VoiceSessionConfig>): void
  setMicStatus(status: MicStatus, error?: string | null, label?: string): void
  setDeviceId(deviceId: string): void
  setVadState(state: VadState): void
  setInterimTranscript(text: string): void
  setTtsPlaying(playing: boolean): void
  setPttHeld(held: boolean): void
  setReplyAudio(timing: ReplyAudioTiming | null): void
  setSpeechInput(path: SpeechPath): void
  setSpeechOutput(path: SpeechPath): void
  setNotice(notice: string | null): void
  reset(): void
}

const DEFAULT_CONFIG = VoiceSessionConfigSchema.parse({})

const INITIAL = {
  config: DEFAULT_CONFIG,
  micStatus: 'off' as MicStatus,
  micError: null,
  micLabel: '',
  deviceId: '',
  vadState: 'idle' as VadState,
  interimTranscript: '',
  ttsPlaying: false,
  pttHeld: false,
  replyAudio: null,
  speechInput: 'server' as SpeechPath,
  speechOutput: 'server' as SpeechPath,
  notice: null,
}

export const useVoiceStore = create<VoiceStoreState>()((set) => ({
  ...INITIAL,
  reset: () => set({ ...INITIAL }),
  setConfig: (config) => set({ config }),
  patchConfig: (patch) => set((s) => ({ config: { ...s.config, ...patch } })),
  setMicStatus: (micStatus, micError = null, label) =>
    set((s) => ({ micStatus, micError, micLabel: label ?? s.micLabel })),
  setDeviceId: (deviceId) => set({ deviceId }),
  setVadState: (vadState) => set({ vadState }),
  setInterimTranscript: (interimTranscript) => set({ interimTranscript }),
  setTtsPlaying: (ttsPlaying) => set({ ttsPlaying }),
  setPttHeld: (pttHeld) => set({ pttHeld }),
  setReplyAudio: (replyAudio) => set({ replyAudio }),
  setSpeechInput: (speechInput) => set({ speechInput }),
  setSpeechOutput: (speechOutput) => set({ speechOutput }),
  setNotice: (notice) => set({ notice }),
}))
