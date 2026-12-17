// TTS in-process via kokoro-js (DESIGN §9.4, PLAN P10.9). The model is read from disk only: the
// setup script downloads it into `IP_TTS_MODEL_DIR`, and remote fetches are switched off, so a
// sentence never leaves the machine. One sentence per `generate` call; kokoro-js's own streaming
// API hangs unless its splitter is closed, so the queue drives sentences explicitly (spike 2).
import { existsSync } from 'node:fs'
import path from 'node:path'
import { floatToInt16 } from './wav'
import { VoiceError, type TtsOptions, type TtsProvider } from './types'

export const KOKORO_MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX'
export const KOKORO_SAMPLE_HZ = 24_000
/** Quantized weights: the measured configuration (RTF about 0.4 on the reference machine). */
const KOKORO_DTYPE = 'q8'
/** Files kokoro-js reads from the model folder. The voices ship inside the npm package. */
export const KOKORO_REQUIRED_FILES = [
  'config.json',
  'tokenizer.json',
  'tokenizer_config.json',
  'onnx/model_quantized.onnx',
] as const

/** The folder the model lives in, under `modelDir` (`<modelDir>/onnx-community/Kokoro-82M-v1.0-ONNX`). */
export function kokoroModelRoot(modelDir: string): string {
  return path.join(modelDir, KOKORO_MODEL_ID)
}

/** Which required model files are missing (empty when the model is ready). */
export function kokoroMissingFiles(modelDir: string): string[] {
  const root = kokoroModelRoot(modelDir)
  return KOKORO_REQUIRED_FILES.filter((file) => !existsSync(path.join(root, file)))
}

interface KokoroModel {
  generate(
    text: string,
    options: { voice: TtsOptions['voiceId']; speed: number },
  ): Promise<{ audio: Float32Array; sampling_rate: number }>
}

export class KokoroOnnxTts implements TtsProvider {
  readonly id = 'kokoro-onnx'
  readonly sampleHz = KOKORO_SAMPLE_HZ
  private model: Promise<KokoroModel> | undefined

  constructor(private readonly modelDir: string) {}

  async synthesize(text: string, options: TtsOptions): Promise<Int16Array> {
    if (options.signal?.aborted) return new Int16Array(0)
    const model = await this.load()
    const raw = await model.generate(text, { voice: options.voiceId, speed: options.speed })
    if (options.signal?.aborted) return new Int16Array(0)
    return floatToInt16(raw.audio)
  }

  private load(): Promise<KokoroModel> {
    this.model ??= this.loadModel().catch((err: unknown) => {
      this.model = undefined // a later sentence may retry (the model folder may have appeared)
      throw err instanceof VoiceError
        ? err
        : new VoiceError('TTS_UNAVAILABLE', `the voice model could not load: ${String(err)}`)
    })
    return this.model
  }

  private async loadModel(): Promise<KokoroModel> {
    const missing = kokoroMissingFiles(this.modelDir)
    if (missing.length > 0) {
      throw new VoiceError(
        'TTS_UNAVAILABLE',
        `the Kokoro voice model is missing ${missing.join(', ')} under ${kokoroModelRoot(this.modelDir)}. Run scripts/setup-voice.sh.`,
      )
    }
    const transformers = await import('@huggingface/transformers')
    transformers.env.localModelPath = `${this.modelDir}${path.sep}`
    transformers.env.allowRemoteModels = false
    const { KokoroTTS } = await import('kokoro-js')
    return KokoroTTS.from_pretrained(KOKORO_MODEL_ID, {
      dtype: KOKORO_DTYPE,
      device: 'cpu',
    }) as unknown as KokoroModel
  }
}
