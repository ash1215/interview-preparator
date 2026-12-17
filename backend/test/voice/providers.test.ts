// Adapters that talk to the outside world (whisper-server, model files), tested without a server:
// fetch is injected, and the model folders are empty temp directories.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadConfig, DEFAULT_STT_PROMPT } from '../../config/default'
import { KOKORO_REQUIRED_FILES, KokoroOnnxTts, kokoroMissingFiles } from '../../src/voice/kokoroTts'
import { SileroVadProvider } from '../../src/voice/sileroVad'
import { VoiceError } from '../../src/voice/types'
import { WhisperHttpStt } from '../../src/voice/whisperHttpStt'
import { concatInt16, encodeWavPcm16, floatToInt16 } from '../../src/voice/wav'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'ip-voice-'))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('WAV encoding', () => {
  it('writes a 16 kHz mono 16-bit RIFF header and the samples, little-endian', () => {
    const pcm = Int16Array.from([0, 1, -1, 32767, -32768])
    const wav = encodeWavPcm16(pcm, 16_000)
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF')
    expect(wav.toString('ascii', 8, 12)).toBe('WAVE')
    expect(wav.readUInt16LE(22)).toBe(1) // mono
    expect(wav.readUInt32LE(24)).toBe(16_000) // sample rate
    expect(wav.readUInt16LE(34)).toBe(16) // bits per sample
    expect(wav.readUInt32LE(40)).toBe(pcm.length * 2) // data bytes
    expect(wav.length).toBe(44 + pcm.length * 2)
    expect(wav.readInt16LE(44 + 2 * 3)).toBe(32767)
    expect(wav.readInt16LE(44 + 2 * 4)).toBe(-32768)
  })

  it('clamps float samples into Int16 range', () => {
    expect(Array.from(floatToInt16(Float32Array.from([0, 1.5, -2, 0.5])))).toEqual([
      0, 32767, -32767, 16384,
    ])
  })

  it('concatenates chunks in order', () => {
    expect(
      Array.from(concatInt16([Int16Array.from([1, 2]), Int16Array.from([3]), new Int16Array(0)])),
    ).toEqual([1, 2, 3])
  })
})

describe('WhisperHttpStt', () => {
  it('posts a WAV with the prompt to /inference and reads the text', async () => {
    let url = ''
    let form: FormData | undefined
    const stt = new WhisperHttpStt({
      baseUrl: 'http://127.0.0.1:5004',
      fetch: (async (input: string | URL | Request, init?: RequestInit) => {
        url = String(input)
        form = init?.body as FormData
        return new Response(JSON.stringify({ text: '  use a hash map  ' }), { status: 200 })
      }) as typeof fetch,
    })
    const result = await stt.transcribe(Int16Array.from([1, 2, 3]), {
      prompt: 'Vocabulary: Big-O.',
    })

    expect(url).toBe('http://127.0.0.1:5004/inference')
    expect(form?.get('response_format')).toBe('json')
    expect(form?.get('prompt')).toBe('Vocabulary: Big-O.')
    const file = form?.get('file') as Blob
    const bytes = Buffer.from(await file.arrayBuffer())
    expect(bytes.toString('ascii', 0, 4)).toBe('RIFF')
    expect(result.text).toBe('use a hash map')
    expect(result.ms).toBeGreaterThanOrEqual(0)
  })

  it('omits the prompt field when there is none', async () => {
    let form: FormData | undefined
    const stt = new WhisperHttpStt({
      baseUrl: 'http://127.0.0.1:5004',
      fetch: (async (_input: string | URL | Request, init?: RequestInit) => {
        form = init?.body as FormData
        return new Response(JSON.stringify({ text: 'ok' }))
      }) as typeof fetch,
    })
    await stt.transcribe(new Int16Array(16))
    expect(form?.has('prompt')).toBe(false)
  })

  it('reports an unreachable server as STT_UNAVAILABLE with a fix', async () => {
    const stt = new WhisperHttpStt({
      baseUrl: 'http://127.0.0.1:5004',
      fetch: (async () => {
        throw new TypeError('fetch failed')
      }) as typeof fetch,
    })
    const error = await stt.transcribe(new Int16Array(16)).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(VoiceError)
    expect((error as VoiceError).code).toBe('STT_UNAVAILABLE')
    expect((error as VoiceError).message).toContain('IP_STT_URL')
  })

  it('reports an HTTP error and an unexpected body as STT_UNAVAILABLE', async () => {
    const failing = new WhisperHttpStt({
      baseUrl: 'http://x',
      fetch: (async () => new Response('nope', { status: 500 })) as typeof fetch,
    })
    await expect(failing.transcribe(new Int16Array(4))).rejects.toMatchObject({
      code: 'STT_UNAVAILABLE',
    })

    const odd = new WhisperHttpStt({
      baseUrl: 'http://x',
      fetch: (async () => new Response('{"segments": []}', { status: 200 })) as typeof fetch,
    })
    await expect(odd.transcribe(new Int16Array(4))).rejects.toMatchObject({
      code: 'STT_UNAVAILABLE',
    })
  })
})

describe('Kokoro model files', () => {
  it('lists every required file when the model folder is empty', () => {
    expect(kokoroMissingFiles(dir)).toEqual([...KOKORO_REQUIRED_FILES])
  })

  it('fails a sentence with a message that names the setup script, without loading the model', async () => {
    const tts = new KokoroOnnxTts(dir)
    const error = await tts
      .synthesize('Hello.', { voiceId: 'af_heart', speed: 1 })
      .catch((e: unknown) => e)
    expect(error).toBeInstanceOf(VoiceError)
    expect((error as VoiceError).code).toBe('TTS_UNAVAILABLE')
    expect((error as VoiceError).message).toContain('scripts/setup-voice.sh')
  })

  it('returns no audio for a sentence that was aborted before it started', async () => {
    const controller = new AbortController()
    controller.abort()
    const out = await new KokoroOnnxTts(dir).synthesize('Hello.', {
      voiceId: 'af_heart',
      speed: 1,
      signal: controller.signal,
    })
    expect(out.length).toBe(0)
  })
})

describe('Silero VAD model', () => {
  it('reports a missing model as VAD_UNAVAILABLE on the first window', async () => {
    const missing = path.join(dir, 'silero_vad.onnx')
    expect(SileroVadProvider.isInstalled(missing)).toBe(false)
    const stream = new SileroVadProvider(missing).createStream()
    const error = await stream.score(new Float32Array(512)).catch((e: unknown) => e)
    expect((error as VoiceError).code).toBe('VAD_UNAVAILABLE')
  })

  it('rejects windows that are not 512 samples', async () => {
    const stream = new SileroVadProvider(path.join(dir, 'missing.onnx')).createStream()
    await expect(stream.score(new Float32Array(256))).rejects.toBeInstanceOf(RangeError)
  })
})

describe('voice configuration', () => {
  it('stores models under the data directory by default, with the measured STT prompt', () => {
    const config = loadConfig({
      env: { IP_DATA_DIR: dir },
      envFile: false,
    })
    expect(config.ttsModelDir).toBe(path.join(dir, 'models'))
    expect(config.vadModelPath).toBe(path.join(dir, 'models', 'silero_vad.onnx'))
    expect(config.sttPrompt).toBe(DEFAULT_STT_PROMPT)
  })

  it('takes model paths from the environment, and IP_STT_PROMPT=off disables STT priming', () => {
    const config = loadConfig({
      env: {
        IP_DATA_DIR: dir,
        IP_TTS_MODEL_DIR: path.join(dir, 'tts'),
        IP_VAD_MODEL_PATH: path.join(dir, 'vad.onnx'),
        IP_STT_PROMPT: 'off',
      },
      envFile: false,
    })
    expect(config.ttsModelDir).toBe(path.join(dir, 'tts'))
    expect(config.vadModelPath).toBe(path.join(dir, 'vad.onnx'))
    expect(config.sttPrompt).toBeUndefined()
  })
})
