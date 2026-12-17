// Test doubles for the voice providers (PLAN P10.1). They are deterministic: no models, no timers.
import type { SttProvider, TtsProvider, VadProvider, VadStream, VoiceProviders } from './types'
import { VoiceError } from './types'

export class FakeStt implements SttProvider {
  readonly id = 'fake-stt'
  readonly calls: Array<{ samples: number; prompt?: string }> = []
  private readonly script: string[]
  private failure: VoiceError | undefined

  /** Transcripts are returned in order; the last one repeats. */
  constructor(...transcripts: string[]) {
    this.script = transcripts.length > 0 ? transcripts : ['']
  }

  fail(error: VoiceError): void {
    this.failure = error
  }

  async transcribe(pcm: Int16Array, options: { prompt?: string } = {}) {
    this.calls.push({ samples: pcm.length, prompt: options.prompt })
    if (this.failure) throw this.failure
    const index = Math.min(this.calls.length - 1, this.script.length - 1)
    return { text: this.script[index] ?? '', ms: 12 }
  }
}

export class FakeTts implements TtsProvider {
  readonly id = 'fake-tts'
  readonly sampleHz = 24_000
  readonly sentences: string[] = []
  /** When set, every synthesis waits for `release()` (lets tests abort mid-flight). */
  private gate: Promise<void> | undefined
  private open: (() => void) | undefined
  private failure: VoiceError | undefined

  holdUntilReleased(): void {
    this.gate = new Promise<void>((resolve) => {
      this.open = resolve
    })
  }

  release(): void {
    this.open?.()
    this.gate = undefined
  }

  fail(error: VoiceError): void {
    this.failure = error
  }

  async synthesize(text: string, options: { signal?: AbortSignal }): Promise<Int16Array> {
    this.sentences.push(text)
    if (this.gate) await this.gate
    if (this.failure) throw this.failure
    // 10 samples per character: the length is a function of the sentence, which tests can check.
    const pcm = new Int16Array(text.length * 10)
    pcm.fill(1000)
    return options.signal?.aborted ? new Int16Array(0) : pcm
  }
}

/**
 * Scores windows by their loudness: anything above `threshold` is speech. Tests feed loud tones for
 * speech and zeros for silence, so the turn detector sees the same shape a real VAD would.
 */
export class FakeVadStream implements VadStream {
  constructor(private readonly threshold = 0.05) {}

  async score(window: Float32Array): Promise<number> {
    let peak = 0
    for (const v of window) peak = Math.max(peak, Math.abs(v))
    return peak > this.threshold ? 0.95 : 0.02
  }

  reset(): void {}
}

export class FakeVad implements VadProvider {
  readonly id = 'fake-vad'
  createStream(): VadStream {
    return new FakeVadStream()
  }
}

export function fakeProviders(
  overrides: Partial<VoiceProviders> = {},
): VoiceProviders & { stt: FakeStt } {
  return {
    stt: new FakeStt(),
    tts: new FakeTts(),
    vad: new FakeVad(),
    ...overrides,
  } as VoiceProviders & { stt: FakeStt }
}
