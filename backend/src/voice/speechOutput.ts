// The spoken side of one AI turn: streamed text in, sentences out, audio frames out (DESIGN §9.2).
// The coordinator owns one per turn. It never waits for audio: the text reply completes on its own
// schedule, and the audio follows through the TTS queue.
import { SentenceChunker } from './sentenceChunker'
import { sanitizeForSpeech } from './speechSanitizer'
import { TtsQueue } from './ttsQueue'
import type { TtsProvider, VoiceError } from './types'

export interface SpeechOutput {
  /** Streamed reply text, as it arrives. */
  push(delta: string): void
  /** The reply is complete: speak whatever is still buffered. Does not wait for the audio. */
  finish(): void
  /** Stops now. Queued and in-flight sentences are dropped. */
  abort(): void
  /** Milliseconds from the start of the turn to the first audio frame, once one has been sent. */
  readonly firstAudioMs: number | undefined
  /** Runs once, when the first audio frame goes out. */
  onFirstAudio(listener: (ms: number) => void): void
}

export interface SpeechOutputDeps {
  utteranceSeq: number
  provider: TtsProvider
  voiceId: string
  speed: number
  /** Milliseconds since the turn started. */
  now: () => number
  /** `ai.tts_sentence`: the sentence as it is spoken. */
  sendSentence: (utteranceSeq: number, spokenText: string) => void
  /** A binary `0x02` frame: PCM for `utteranceSeq` at `sampleHz`. */
  sendAudio: (utteranceSeq: number, sampleHz: number, pcm: Int16Array) => void
  onError: (error: VoiceError) => void
}

export function createSpeechOutput(deps: SpeechOutputDeps): SpeechOutput {
  const chunker = new SentenceChunker()
  const listeners: Array<(ms: number) => void> = []
  const startedAt = deps.now()
  let firstAudioMs: number | undefined

  const queue = new TtsQueue({
    provider: deps.provider,
    voiceId: deps.voiceId,
    speed: deps.speed,
    onAudio: (pcm, sampleHz) => {
      if (firstAudioMs === undefined) {
        firstAudioMs = deps.now() - startedAt
        for (const listener of listeners.splice(0)) listener(firstAudioMs)
      }
      deps.sendAudio(deps.utteranceSeq, sampleHz, pcm)
    },
    onError: deps.onError,
  })

  function speak(sentence: string): void {
    const spoken = sanitizeForSpeech(sentence)
    if (spoken === '') return
    deps.sendSentence(deps.utteranceSeq, spoken)
    queue.enqueue(spoken)
  }

  let aborted = false

  return {
    push(delta) {
      if (aborted) return
      for (const sentence of chunker.push(delta)) speak(sentence)
    },
    finish() {
      if (aborted) return
      for (const sentence of chunker.flush()) speak(sentence)
    },
    abort() {
      aborted = true
      chunker.reset()
      queue.abort()
    },
    get firstAudioMs() {
      return firstAudioMs
    },
    onFirstAudio(listener) {
      if (firstAudioMs !== undefined) listener(firstAudioMs)
      else listeners.push(listener)
    },
  }
}
