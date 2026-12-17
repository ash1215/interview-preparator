// STT via a whisper.cpp server (`whisper-server`) on `IP_STT_URL` (DESIGN §9.1, PLAN P10.6).
// Contract: `POST /inference` with multipart `file` (WAV), `response_format=json`, optional
// `prompt`; the answer is `{"text": "..."}`. Verified against whisper.cpp base.en in the Phase 10 spike.
import { encodeWavPcm16 } from './wav'
import { MIC_HZ, VoiceError, type SttProvider, type SttResult } from './types'

export const WHISPER_TIMEOUT_MS = 20_000

export interface WhisperHttpOptions {
  /** Base URL of the server, for example http://127.0.0.1:5004. */
  baseUrl: string
  /** Default vocabulary prompt, seeded into every request unless the caller overrides it. */
  prompt?: string
  timeoutMs?: number
  fetch?: typeof fetch
}

export class WhisperHttpStt implements SttProvider {
  readonly id = 'whisper-cpp'
  private readonly endpoint: URL
  private readonly fetchFn: typeof fetch

  constructor(private readonly options: WhisperHttpOptions) {
    this.endpoint = new URL('/inference', options.baseUrl)
    this.fetchFn = options.fetch ?? fetch
  }

  async transcribe(pcm: Int16Array, call: { prompt?: string } = {}): Promise<SttResult> {
    const started = performance.now()
    const form = new FormData()
    form.append(
      'file',
      new Blob([new Uint8Array(encodeWavPcm16(pcm, MIC_HZ))], { type: 'audio/wav' }),
      'utterance.wav',
    )
    form.append('response_format', 'json')
    const prompt = call.prompt ?? this.options.prompt
    if (prompt) form.append('prompt', prompt)

    let res: Response
    try {
      res = await this.fetchFn(this.endpoint, {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(this.options.timeoutMs ?? WHISPER_TIMEOUT_MS),
      })
    } catch (err) {
      throw new VoiceError(
        'STT_UNAVAILABLE',
        `speech-to-text is not reachable at ${this.options.baseUrl} (${String(err)}). Start whisper-server or check IP_STT_URL.`,
      )
    }
    if (!res.ok) {
      throw new VoiceError('STT_UNAVAILABLE', `speech-to-text answered HTTP ${res.status}`)
    }

    const body: unknown = await res.json().catch(() => null)
    const text =
      body !== null && typeof body === 'object' && 'text' in body && typeof body.text === 'string'
        ? body.text
        : null
    if (text === null) {
      throw new VoiceError('STT_UNAVAILABLE', 'speech-to-text returned an unexpected body')
    }
    return { text: text.trim(), ms: performance.now() - started }
  }
}
