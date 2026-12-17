// Silero VAD v5 via onnxruntime-node (DESIGN §9.3, PLAN P10.11). One ONNX session is shared by every
// stream; each stream carries its own recurrent state, so interviews do not hear each other.
// Model contract (checked in the spike): inputs `input` [1, 512] f32, `state` [2, 1, 128] f32,
// `sr` int64 [16000]; outputs `output` (speech probability), `stateN`.
import { existsSync } from 'node:fs'
import { VAD_WINDOW_SAMPLES, VoiceError, type VadProvider, type VadStream } from './types'

const STATE_LEN = 2 * 128

type Ort = typeof import('onnxruntime-node')
type Session = {
  run(feeds: Record<string, unknown>): Promise<Record<string, { data: unknown }>>
}
interface Loaded {
  ort: Ort
  session: Session
}

export class SileroVadProvider implements VadProvider {
  readonly id = 'silero-vad'
  private loaded: Promise<Loaded> | undefined

  constructor(private readonly modelPath: string) {}

  /** True when the model file is present. The session itself loads on first use. */
  static isInstalled(modelPath: string): boolean {
    return existsSync(modelPath)
  }

  createStream(): VadStream {
    // Loads eagerly so a missing model is reported early; an unused stream must not leave a rejection behind.
    const loaded = this.load()
    loaded.catch(() => undefined)
    return new SileroStream(loaded)
  }

  private load(): Promise<Loaded> {
    this.loaded ??= this.loadSession().catch((err: unknown) => {
      this.loaded = undefined
      throw err instanceof VoiceError
        ? err
        : new VoiceError(
            'VAD_UNAVAILABLE',
            `the voice-activity model could not load: ${String(err)}`,
          )
    })
    return this.loaded
  }

  private async loadSession(): Promise<Loaded> {
    if (!SileroVadProvider.isInstalled(this.modelPath)) {
      throw new VoiceError(
        'VAD_UNAVAILABLE',
        `the Silero VAD model is missing at ${this.modelPath}. Run scripts/setup-voice.sh.`,
      )
    }
    const ort = await import('onnxruntime-node')
    const session = (await ort.InferenceSession.create(this.modelPath)) as unknown as Session
    return { ort, session }
  }
}

class SileroStream implements VadStream {
  private state = new Float32Array(STATE_LEN)

  constructor(private readonly loaded: Promise<Loaded>) {}

  async score(window: Float32Array): Promise<number> {
    if (window.length !== VAD_WINDOW_SAMPLES) {
      throw new RangeError(`VAD windows are ${VAD_WINDOW_SAMPLES} samples, got ${window.length}`)
    }
    const { ort, session } = await this.loaded
    const out = await session.run({
      input: new ort.Tensor('float32', window, [1, VAD_WINDOW_SAMPLES]),
      state: new ort.Tensor('float32', this.state, [2, 1, 128]),
      sr: new ort.Tensor('int64', BigInt64Array.from([16000n]), [1]),
    })
    this.state = Float32Array.from(out.stateN?.data as Float32Array)
    return (out.output?.data as Float32Array)[0] ?? 0
  }

  reset(): void {
    this.state = new Float32Array(STATE_LEN)
  }
}
