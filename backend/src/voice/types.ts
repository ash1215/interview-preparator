// Contracts of the voice pipeline (DESIGN §9, PLAN P10.1). Providers are injected: the real ones
// are the whisper.cpp sidecar (STT), kokoro-js (TTS) and Silero (VAD); tests use the fakes in
// `fakes.ts`. Nothing here knows about sockets or interviews.
import type { ErrorCode } from '@ip/shared'

/** The browser sends 16 kHz mono 16-bit PCM. Every stage downstream uses this rate. */
export const MIC_HZ = 16_000
/** Silero v5 takes 512-sample windows at 16 kHz: 32 ms each. */
export const VAD_WINDOW_SAMPLES = 512
export const VAD_WINDOW_MS = (VAD_WINDOW_SAMPLES / MIC_HZ) * 1000

export type VoiceErrorCode = Extract<
  ErrorCode,
  'STT_UNAVAILABLE' | 'TTS_UNAVAILABLE' | 'VAD_UNAVAILABLE' | 'INTERNAL_ERROR'
>

/** A failure the candidate can recover from (the text path still works). */
export class VoiceError extends Error {
  constructor(
    readonly code: VoiceErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'VoiceError'
  }
}

export interface SttResult {
  text: string
  /** Wall time of the provider call. */
  ms: number
}

export interface SttProvider {
  readonly id: string
  /** `pcm` is 16 kHz mono Int16. `prompt` seeds the vocabulary (CS terms). */
  transcribe(pcm: Int16Array, options?: { prompt?: string }): Promise<SttResult>
}

export interface TtsOptions {
  voiceId: string
  speed: number
  signal?: AbortSignal
}

export interface TtsProvider {
  readonly id: string
  /** Sample rate of the PCM that `synthesize` returns. */
  readonly sampleHz: number
  /** Synthesizes one sentence. Returns Int16 PCM at `sampleHz`. */
  synthesize(text: string, options: TtsOptions): Promise<Int16Array>
  /** Releases anything held open (a worker thread). Called on shutdown. */
  dispose?(): Promise<void>
}

/** One stream of VAD state. Scores consecutive 512-sample windows of a single mic. */
export interface VadStream {
  /** Speech probability in [0, 1] for one window of float samples in [-1, 1]. */
  score(window: Float32Array): Promise<number>
  reset(): void
}

export interface VadProvider {
  readonly id: string
  createStream(): VadStream
}

export interface VoiceProviders {
  stt: SttProvider
  tts: TtsProvider | null
  vad: VadProvider | null
}
