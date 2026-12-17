// The voice controller against fakes: microphone, audio output, browser speech and the socket.
// Covers push to talk, hands-free, barge-in, echo-safe playback status, reply timing, and the
// fallbacks taken when the local speech servers are missing (PLAN P10.5–P10.17).
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  encodeTtsFrame,
  VoiceSessionConfigSchema,
  type WsClientMessage,
  type WsServerMessage,
} from '@ip/shared'
import { useVoiceStore } from '../stores/voiceStore'
import { MicError, type MicCapture, type MicStartOptions } from './micCapture'
import type { AudioOutput } from './playbackScheduler'
import type { BrowserSpeaker, RecognitionHandle, RecognitionHandlers } from './browserSpeech'
import { VoiceController, type VoiceDeps } from './voiceController'

// ── fakes ────────────────────────────────────────────────────────────────────

class FakeSource {
  buffer: { duration: number } | null = null
  onended: (() => void) | null = null
  starts: number[] = []
  stopped = false
  connect(): void {}
  disconnect(): void {}
  start(when: number): void {
    this.starts.push(when)
  }
  stop(): void {
    this.stopped = true
  }
}

class FakeOutput {
  currentTime = 0
  readonly destination = {}
  readonly sources: FakeSource[] = []
  createBuffer(_c: number, length: number, sampleRate: number) {
    return { duration: length / sampleRate, getChannelData: () => new Float32Array(length) }
  }
  createBufferSource(): FakeSource {
    const s = new FakeSource()
    this.sources.push(s)
    return s
  }
  resume(): Promise<void> {
    return Promise.resolve()
  }
}

class FakeSpeaker implements BrowserSpeaker {
  readonly spoken: { text: string; rate: number; end(): void }[] = []
  cancelled = 0
  speak(text: string, options: { rate: number; onEnd(): void }): void {
    this.spoken.push({ text, rate: options.rate, end: options.onEnd })
  }
  cancel(): void {
    this.cancelled += 1
  }
}

class FakeRecognizer {
  handlers: RecognitionHandlers | null = null
  stopped = 0
  start(handlers: RecognitionHandlers): RecognitionHandle {
    this.handlers = handlers
    return {
      stop: () => {
        this.stopped += 1
      },
    }
  }
}

interface Harness {
  controller: VoiceController
  sent: WsClientMessage[]
  frames: Uint8Array[]
  texts: string[]
  output: FakeOutput
  speaker: FakeSpeaker
  recognizer: FakeRecognizer
  mic: { onFrame: ((pcm: Int16Array) => void) | null; stopped: boolean }
  clock: { t: number }
  /** Lets the captured workspace promise settle. */
  settle(): Promise<void>
}

function harness(options: { micError?: MicError; speaker?: BrowserSpeaker | null } = {}): Harness {
  const sent: WsClientMessage[] = []
  const frames: Uint8Array[] = []
  const texts: string[] = []
  const output = new FakeOutput()
  const speaker = new FakeSpeaker()
  const recognizer = new FakeRecognizer()
  const mic = { onFrame: null as ((pcm: Int16Array) => void) | null, stopped: false }
  const clock = { t: 0 }
  const deps: VoiceDeps = {
    send: (m) => {
      sent.push(m)
      return true
    },
    sendBinary: (f) => {
      frames.push(f)
      return true
    },
    captureWorkspace: async () => ({ whiteboardPngBase64: 'PNG' }),
    sendText: (t) => {
      texts.push(t)
      return true
    },
    startMic: async (opts: MicStartOptions): Promise<MicCapture> => {
      if (options.micError) throw options.micError
      mic.onFrame = opts.onFrame
      return {
        deviceLabel: 'Test microphone',
        stop: () => {
          mic.stopped = true
        },
      }
    },
    createOutput: () => output as unknown as AudioOutput,
    speaker: options.speaker === undefined ? speaker : options.speaker,
    recognizer: (handlers) => recognizer.start(handlers),
    now: () => clock.t,
  }
  const controller = new VoiceController(deps)
  return {
    controller,
    sent,
    frames,
    texts,
    output,
    speaker,
    recognizer,
    mic,
    clock,
    settle: () => new Promise((resolve) => setTimeout(resolve, 0)),
  }
}

/** Sends a server message through the controller, as the session hook does. */
function server(h: Harness, message: WsServerMessage): void {
  h.controller.onServerMessage(message)
}

function ttsFrame(seq: number, samples = 24000): ArrayBuffer {
  const frame = encodeTtsFrame(seq, 24000, new Int16Array(samples))
  return frame.buffer as ArrayBuffer
}

function turnStart(seq: number): WsServerMessage {
  return { type: 'ai.turn_start', turnId: `turn-${seq}`, utteranceSeq: seq, providerId: 'fake' }
}

const micFrame = () => new Int16Array(1024)

let active: Harness | undefined

beforeEach(() => {
  useVoiceStore.getState().reset()
})

afterEach(() => {
  active?.controller.dispose()
  active = undefined
})

function start(options?: Parameters<typeof harness>[0]): Harness {
  const h = harness(options)
  active = h
  return h
}

// ── tests ────────────────────────────────────────────────────────────────────

describe('VoiceController: turning voice on and off', () => {
  it('starts the microphone and tells the server voice is on', async () => {
    const h = start()
    await h.controller.enable()
    expect(useVoiceStore.getState().micStatus).toBe('on')
    expect(useVoiceStore.getState().micLabel).toBe('Test microphone')
    expect(h.sent.at(-1)).toMatchObject({ type: 'voice.configure', config: { enabled: true } })
  })

  it('shows the reason when the microphone is refused, and does not claim voice is on', async () => {
    const h = start({ micError: new MicError('permission_denied') })
    await h.controller.enable()
    const store = useVoiceStore.getState()
    expect(store.micStatus).toBe('error')
    expect(store.micError).toContain('Microphone access is blocked')
    expect(h.sent.some((m) => m.type === 'voice.configure')).toBe(false)
  })

  it('turning voice off releases the microphone and sends the setting', async () => {
    const h = start()
    await h.controller.enable()
    h.controller.disable()
    expect(h.mic.stopped).toBe(true)
    expect(useVoiceStore.getState().micStatus).toBe('off')
    expect(h.sent.at(-1)).toMatchObject({ type: 'voice.configure', config: { enabled: false } })
  })

  it('leaving the page releases the microphone but keeps the saved setting', async () => {
    const h = start()
    await h.controller.enable()
    const before = h.sent.length
    h.controller.dispose()
    expect(h.mic.stopped).toBe(true)
    expect(h.sent.slice(before).some((m) => m.type === 'voice.configure')).toBe(false)
  })
})

describe('VoiceController: push to talk', () => {
  it('sends microphone frames only while the button is held, then commits with the workspace', async () => {
    const h = start()
    await h.controller.enable()
    h.mic.onFrame?.(micFrame()) // not held: nothing goes out
    expect(h.frames).toHaveLength(0)

    h.controller.pttDown()
    expect(h.sent.at(-1)).toEqual({ type: 'voice.ptt_start' })
    h.mic.onFrame?.(micFrame())
    h.mic.onFrame?.(micFrame())
    expect(h.frames).toHaveLength(2)
    expect(h.frames[0]?.[0]).toBe(0x01) // mic frame header

    h.controller.pttUp()
    h.mic.onFrame?.(micFrame()) // released: nothing more goes out
    expect(h.frames).toHaveLength(2)

    await h.settle()
    expect(h.sent.at(-1)).toEqual({ type: 'voice.ptt_commit', whiteboardPngBase64: 'PNG' })
  })

  it('does nothing before voice is on', () => {
    const h = start()
    h.controller.pttDown()
    expect(h.sent).toHaveLength(0)
  })

  it('measures the time from the end of speech to the first audio of the reply', async () => {
    const h = start()
    await h.controller.enable()
    h.clock.t = 1000
    h.controller.pttDown()
    h.clock.t = 1500
    h.controller.pttUp()

    h.clock.t = 1600
    server(h, turnStart(1))
    h.clock.t = 1900
    h.controller.onBinary(ttsFrame(1))

    expect(useVoiceStore.getState().replyAudio).toEqual({ turnSeq: 1, ms: 400 })
  })
})

describe('VoiceController: hands-free and barge-in', () => {
  it('streams microphone frames without a button in hands-free mode', async () => {
    const h = start()
    await h.controller.enable()
    h.controller.configure({ mode: 'vad' })
    h.mic.onFrame?.(micFrame())
    h.mic.onFrame?.(micFrame())
    expect(h.frames).toHaveLength(2)
  })

  it('reports playback to the server while the reply is audible', async () => {
    const h = start()
    await h.controller.enable()
    server(h, turnStart(1))
    h.controller.onBinary(ttsFrame(1))
    expect(h.sent.at(-1)).toEqual({
      type: 'voice.playback_status',
      playing: true,
      currentUtteranceSeq: 1,
    })
    expect(useVoiceStore.getState().ttsPlaying).toBe(true)
  })

  it('stops the reply at once when the candidate talks over it, and tells the server', async () => {
    const h = start()
    await h.controller.enable()
    server(h, turnStart(1))
    h.controller.onBinary(ttsFrame(1))
    const source = h.output.sources[0]

    server(h, { type: 'voice.vad_status', state: 'speaking', speechProb: 0.9 })

    expect(source?.stopped).toBe(true)
    // The server hears that playback has stopped, then that the candidate barged in.
    expect(h.sent.slice(-2)).toEqual([
      { type: 'voice.playback_status', playing: false },
      { type: 'voice.barge_in', reason: 'user_speech' },
    ])
  })

  it('drops late audio of the interrupted reply, but plays the next one', async () => {
    const h = start()
    await h.controller.enable()
    server(h, turnStart(1))
    h.controller.onBinary(ttsFrame(1))
    server(h, { type: 'voice.vad_status', state: 'speaking' })

    h.controller.onBinary(ttsFrame(1)) // a late sentence of the reply that was cut
    expect(h.output.sources).toHaveLength(1)

    server(h, turnStart(2))
    h.controller.onBinary(ttsFrame(2))
    expect(h.output.sources).toHaveLength(2)
  })

  it('does not barge in when nothing is playing', async () => {
    const h = start()
    await h.controller.enable()
    server(h, { type: 'voice.vad_status', state: 'speaking' })
    expect(h.sent.some((m) => m.type === 'voice.barge_in')).toBe(false)
  })

  it('the stop button silences the reply and cancels it on the server', async () => {
    const h = start()
    await h.controller.enable()
    server(h, turnStart(1))
    h.controller.onBinary(ttsFrame(1))
    h.controller.stopSpeaking()
    expect(
      h.sent.some((m) => m.type === 'voice.barge_in' && m.reason === 'manual_stop_button'),
    ).toBe(true)
    expect(h.output.sources[0]?.stopped).toBe(true)
  })

  it('reports the end of speech when the server commits a hands-free turn', async () => {
    const h = start()
    await h.controller.enable()
    h.controller.configure({ mode: 'vad' })
    h.clock.t = 100
    server(h, { type: 'voice.vad_status', state: 'speaking' })
    h.clock.t = 900
    server(h, { type: 'voice.vad_status', state: 'thinking_hold' })
    h.clock.t = 2000
    server(h, { type: 'voice.vad_status', state: 'idle' }) // committed
    server(h, turnStart(1))
    h.clock.t = 2300
    h.controller.onBinary(ttsFrame(1))
    expect(useVoiceStore.getState().replyAudio).toEqual({ turnSeq: 1, ms: 300 })
  })
})

describe('VoiceController: transcripts and notices', () => {
  it('shows the interim transcript and clears it when the words are final', async () => {
    const h = start()
    server(h, { type: 'voice.transcript', interim: true, text: 'use a ha' })
    expect(useVoiceStore.getState().interimTranscript).toBe('use a ha')
    server(h, { type: 'voice.transcript', interim: false, text: 'use a hash map' })
    expect(useVoiceStore.getState().interimTranscript).toBe('')
  })

  it('switches to browser recognition when the local speech server is down', () => {
    const h = start()
    server(h, { type: 'error', code: 'STT_UNAVAILABLE', message: 'x', recoverable: true })
    expect(useVoiceStore.getState().speechInput).toBe('browser')
    expect(useVoiceStore.getState().notice).toContain('Speak your answer again')
  })

  it('switches to browser voice output when the local voice is down', () => {
    const h = start()
    server(h, { type: 'error', code: 'TTS_UNAVAILABLE', message: 'x', recoverable: true })
    expect(useVoiceStore.getState().speechOutput).toBe('browser')
    expect(useVoiceStore.getState().notice).toContain('reads replies aloud')
  })

  it('reports a missing voice-activity model and keeps push to talk working', () => {
    const h = start()
    server(h, { type: 'error', code: 'VAD_UNAVAILABLE', message: 'x', recoverable: true })
    expect(useVoiceStore.getState().notice).toContain('Push to talk still works')
  })
})

describe('VoiceController: browser fallbacks', () => {
  it('reads sentences aloud with the browser voice, at the chosen speed, and reports it as playing', async () => {
    const h = start()
    await h.controller.enable()
    useVoiceStore.getState().setSpeechOutput('browser')
    h.controller.configure({ speed: 1.25 })
    server(h, { type: 'ai.tts_sentence', turnId: 't', utteranceSeq: 1, spokenText: 'Hello there.' })

    expect(h.speaker.spoken).toHaveLength(1)
    expect(h.speaker.spoken[0]).toMatchObject({ text: 'Hello there.', rate: 1.25 })
    expect(useVoiceStore.getState().ttsPlaying).toBe(true)

    h.speaker.spoken[0]?.end()
    expect(useVoiceStore.getState().ttsPlaying).toBe(false)
    expect(h.sent.at(-1)).toEqual({ type: 'voice.playback_status', playing: false })
  })

  it('ignores server audio frames while the browser is the voice', async () => {
    const h = start()
    await h.controller.enable()
    useVoiceStore.getState().setSpeechOutput('browser')
    server(h, turnStart(1))
    h.controller.onBinary(ttsFrame(1))
    expect(h.output.sources).toHaveLength(0)
  })

  it('says so when the browser cannot read replies aloud', async () => {
    const h = start({ speaker: null })
    await h.controller.enable()
    useVoiceStore.getState().setSpeechOutput('browser')
    server(h, { type: 'ai.tts_sentence', turnId: 't', utteranceSeq: 1, spokenText: 'Hi.' })
    expect(useVoiceStore.getState().notice).toContain('cannot read replies aloud')
  })

  it('push to talk with browser recognition sends the heard words as a chat message', async () => {
    const h = start()
    useVoiceStore.getState().setSpeechInput('browser')
    await h.controller.enable()

    h.controller.pttDown()
    expect(h.recognizer.handlers).not.toBeNull()
    h.recognizer.handlers?.onInterim('use a hash')
    expect(useVoiceStore.getState().interimTranscript).toBe('use a hash')
    expect(h.sent.some((m) => m.type === 'voice.ptt_start')).toBe(false)

    h.controller.pttUp()
    expect(h.recognizer.stopped).toBe(1)
    h.recognizer.handlers?.onFinal('use a hash map')
    expect(h.texts).toEqual(['use a hash map'])
    expect(useVoiceStore.getState().interimTranscript).toBe('')
    expect(h.frames).toHaveLength(0)
  })

  it('an empty press sends nothing to the chat', async () => {
    const h = start()
    useVoiceStore.getState().setSpeechInput('browser')
    await h.controller.enable()
    h.controller.pttDown()
    h.controller.pttUp()
    h.recognizer.handlers?.onFinal('')
    expect(h.texts).toEqual([])
  })
})

describe('VoiceController: settings', () => {
  it('sends the whole config, so the server has the full picture', async () => {
    const h = start()
    h.controller.configure({ vadSilenceMs: 2200 })
    const last = h.sent.at(-1)
    expect(last).toMatchObject({ type: 'voice.configure', config: { vadSilenceMs: 2200 } })
    expect(VoiceSessionConfigSchema.safeParse((last as { config: unknown }).config).success).toBe(
      true,
    )
  })

  it('takes the interview’s saved settings from the server without echoing them back', () => {
    const h = start()
    const before = h.sent.length
    h.controller.syncFromServer(VoiceSessionConfigSchema.parse({ enabled: true, mode: 'vad' }))
    expect(useVoiceStore.getState().config.mode).toBe('vad')
    expect(h.sent.length).toBe(before)
  })
})
