// Synthesizes sentences one at a time, in order, and forwards the audio (DESIGN §9.2 step 4).
// `abort` drops everything queued and discards the sentence in flight, so nothing from a stopped
// reply reaches the speakers (PLAN P10.9, P10.13).
import type { TtsProvider } from './types'
import { VoiceError } from './types'

export interface TtsQueueOptions {
  provider: TtsProvider
  voiceId: string
  speed: number
  /** Receives each sentence's audio, in order. */
  onAudio: (pcm: Int16Array, sampleHz: number) => void
  /** A sentence could not be synthesized. The queue stops; the text reply is unaffected. */
  onError: (error: VoiceError) => void
}

export class TtsQueue {
  private readonly items: string[] = []
  private readonly controller = new AbortController()
  private running = false

  constructor(private readonly options: TtsQueueOptions) {}

  get aborted(): boolean {
    return this.controller.signal.aborted
  }

  /** Queues one sentence. Ignored after `abort`. */
  enqueue(sentence: string): void {
    if (this.aborted || sentence.trim() === '') return
    this.items.push(sentence)
    if (!this.running) void this.pump()
  }

  /** Stops everything: the queue is emptied and the sentence in flight is discarded. */
  abort(): void {
    if (this.aborted) return
    this.items.length = 0
    this.controller.abort()
  }

  /** Resolves when the queue has nothing left to synthesize (or was aborted). For tests. */
  async idle(): Promise<void> {
    while (this.running) await new Promise((resolve) => setImmediate(resolve))
  }

  private async pump(): Promise<void> {
    this.running = true
    try {
      while (!this.aborted) {
        const sentence = this.items.shift()
        if (sentence === undefined) break
        const pcm = await this.options.provider.synthesize(sentence, {
          voiceId: this.options.voiceId,
          speed: this.options.speed,
          signal: this.controller.signal,
        })
        if (this.aborted) break
        if (pcm.length > 0) this.options.onAudio(pcm, this.options.provider.sampleHz)
      }
    } catch (err) {
      if (!this.aborted) {
        this.items.length = 0
        this.options.onError(
          err instanceof VoiceError
            ? err
            : new VoiceError('TTS_UNAVAILABLE', `speech synthesis failed: ${String(err)}`),
        )
      }
    } finally {
      this.running = false
    }
  }
}
