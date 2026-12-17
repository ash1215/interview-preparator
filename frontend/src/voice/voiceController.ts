// The voice side of an interview page (PLAN P10.5, P10.12–P10.16). One instance per page:
//  - push to talk: hold the button, microphone frames go to the server, release commits the turn;
//  - hands-free: the server decides when the candidate has finished;
//  - barge-in: when the candidate starts talking over the reply, the audio stops here at once and
//    the server is told, so the AI turn is cut too;
//  - playback status is reported so the server's echo guard knows when the reply is audible;
//  - reply timing: from the end of the candidate's speech to the first audio (the gate metric).
// Browser speech takes over when the local servers are missing (STT_UNAVAILABLE, TTS_UNAVAILABLE).
import {
  decodeBinaryFrame,
  encodeMicFrame,
  pcmBytesToInt16,
  type VoiceSessionConfig,
  type WorkspacePatch,
  type WsClientMessage,
  type WsServerMessage,
} from '@ip/shared'
import { useVoiceStore } from '../stores/voiceStore'
import { MicError, startMic, type MicCapture, type MicStartOptions } from './micCapture'
import { PcmPlaybackScheduler, type AudioOutput } from './playbackScheduler'
import {
  createBrowserSpeaker,
  startBrowserRecognition,
  type BrowserSpeaker,
  type RecognitionHandle,
  type RecognitionHandlers,
} from './browserSpeech'

export interface WorkspaceSnapshot {
  patch?: WorkspacePatch
  whiteboardPngBase64?: string
}

export interface VoiceDeps {
  send(message: WsClientMessage): boolean
  sendBinary(frame: Uint8Array): boolean
  /** The editor's text and drawing as they are now (the picture is drawn first). */
  captureWorkspace(): Promise<WorkspaceSnapshot>
  /** Sends words heard by browser speech recognition as a chat message. */
  sendText(text: string): boolean
  startMic?(options: MicStartOptions): Promise<MicCapture>
  createOutput?(): AudioOutput
  /** `null` means the browser has no speech synthesis. Defaults to the browser's own. */
  speaker?: BrowserSpeaker | null
  recognizer?(handlers: RecognitionHandlers): RecognitionHandle | null
  now?(): number
}

const VOICE_ERROR_CODES = new Set(['STT_UNAVAILABLE', 'TTS_UNAVAILABLE', 'VAD_UNAVAILABLE'])

function defaultOutput(): AudioOutput {
  return new AudioContext()
}

export class VoiceController {
  private mic: MicCapture | undefined
  private playback: PcmPlaybackScheduler | undefined
  private readonly speaker: BrowserSpeaker | null
  private recognition: RecognitionHandle | undefined
  private speakCount = 0
  private reportedPlaying = false
  /** When the candidate stopped speaking (button released, or hands-free committed). */
  private speechEndedAt: number | null = null
  /** When each turn started, by utterance number, for the first-audio timing. */
  private readonly turnStartedAt = new Map<number, number>()
  private disposed = false
  private readonly now: () => number

  constructor(private readonly deps: VoiceDeps) {
    this.now = deps.now ?? Date.now
    this.speaker = deps.speaker !== undefined ? deps.speaker : createBrowserSpeaker()
  }

  /** Turns voice on. Call from a click: the microphone and audio need a user gesture. */
  async enable(): Promise<void> {
    const store = useVoiceStore.getState()
    if (store.micStatus === 'on' || store.micStatus === 'starting') return
    store.setMicStatus('starting', null)
    this.ensurePlayback()
    void this.playback?.resume()

    if (store.speechInput === 'server') {
      try {
        this.mic = await (this.deps.startMic ?? startMic)({
          deviceId: store.deviceId || undefined,
          onFrame: (pcm) => this.onMicFrame(pcm),
        })
        store.setMicStatus('on', null, this.mic.deviceLabel)
      } catch (err) {
        store.setMicStatus(
          'error',
          err instanceof MicError ? err.message : 'The microphone could not be started.',
        )
        return
      }
    } else {
      store.setMicStatus('on', null)
    }
    store.patchConfig({ enabled: true })
    this.sendConfig()
  }

  /** Turns voice off: the microphone is released and the reply stops being spoken here. */
  disable(): void {
    this.releaseLocal()
    useVoiceStore.getState().patchConfig({ enabled: false })
    this.sendConfig()
  }

  /** Changes a saved setting. The server uses it from the next turn. */
  configure(patch: Partial<VoiceSessionConfig>): void {
    useVoiceStore.getState().patchConfig(patch)
    this.sendConfig()
  }

  /** The interview's saved settings arrived from the server. Nothing is sent back. */
  syncFromServer(config: VoiceSessionConfig): void {
    useVoiceStore.getState().setConfig(config)
  }

  pttDown(): void {
    const store = useVoiceStore.getState()
    if (store.micStatus !== 'on' || store.pttHeld || store.config.mode !== 'ptt') return
    store.setPttHeld(true)
    if (store.speechInput === 'browser') {
      this.startBrowserListening()
      return
    }
    this.deps.send({ type: 'voice.ptt_start' })
  }

  pttUp(): void {
    const store = useVoiceStore.getState()
    if (!store.pttHeld) return
    store.setPttHeld(false)
    this.speechEndedAt = this.now()
    if (store.speechInput === 'browser') {
      this.recognition?.stop()
      this.recognition = undefined
      return
    }
    // The workspace is read now, after the last microphone frame has gone; then the turn commits.
    void this.deps.captureWorkspace().then((snapshot) => {
      this.deps.send({ type: 'voice.ptt_commit', ...snapshot })
    })
  }

  /** The stop button: silences the reply here and cancels it on the server. */
  stopSpeaking(): void {
    this.bargeIn('manual_stop_button')
  }

  /** A server message that belongs to voice (see the session hook for the routing). */
  onServerMessage(message: WsServerMessage): void {
    const store = useVoiceStore.getState()
    switch (message.type) {
      case 'voice.vad_status': {
        const before = store.vadState
        store.setVadState(message.state)
        if (message.state === 'speaking') {
          this.speechEndedAt = null
          // The candidate talks over the reply: stop it here first, then tell the server.
          if (this.combinedPlaying()) this.bargeIn('user_speech')
        } else if (before !== 'idle' && message.state === 'idle') {
          // The server committed the turn: this is when the candidate's speech ended.
          this.speechEndedAt = this.now()
        }
        break
      }
      case 'voice.transcript':
        store.setInterimTranscript(message.interim ? message.text : '')
        break
      case 'ai.turn_start':
        this.playback?.noteUtterance(message.utteranceSeq)
        this.turnStartedAt.set(message.utteranceSeq, this.now())
        this.forgetOldTurns()
        break
      case 'ai.tts_sentence':
        if (store.speechOutput === 'browser') this.speak(message.spokenText)
        break
      case 'error':
        this.onVoiceError(message.code)
        break
      default:
        break
    }
  }

  /** A binary frame from the server: `0x02` TTS audio. */
  onBinary(data: ArrayBuffer): void {
    const frame = decodeBinaryFrame(new Uint8Array(data))
    if (!frame || frame.kind !== 'tts') return
    const playback = this.playback
    if (!playback || useVoiceStore.getState().speechOutput === 'browser') return
    const accepted = playback.enqueue(
      frame.utteranceSeq,
      frame.sampleHz,
      pcmBytesToInt16(frame.pcm),
    )
    if (accepted && this.speechEndedAt !== null) {
      useVoiceStore.getState().setReplyAudio({
        turnSeq: frame.utteranceSeq,
        ms: Math.max(0, Math.round(this.now() - this.speechEndedAt)),
      })
      this.speechEndedAt = null
    }
  }

  /** Leaving the page. Releases the device and the audio, but keeps the saved settings as they are. */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.releaseLocal()
    void this.playback?.dispose()
    this.playback = undefined
    useVoiceStore.getState().reset()
  }

  // ── internals ──────────────────────────────────────────────────────────────

  private onMicFrame(pcm: Int16Array): void {
    const store = useVoiceStore.getState()
    if (store.micStatus !== 'on') return
    // Push to talk sends only while the button is held; hands-free sends all the time.
    const streaming = store.config.mode === 'vad' || store.pttHeld
    if (streaming) this.deps.sendBinary(encodeMicFrame(pcm))
  }

  /** Stops the microphone, recognition and audio on this page. Settings are left alone. */
  private releaseLocal(): void {
    this.mic?.stop()
    this.mic = undefined
    this.recognition?.stop()
    this.recognition = undefined
    this.silence()
    const store = useVoiceStore.getState()
    store.setMicStatus('off', null)
    store.setPttHeld(false)
    store.setInterimTranscript('')
  }

  private bargeIn(reason: 'user_speech' | 'manual_stop_button'): void {
    this.silence()
    this.deps.send({ type: 'voice.barge_in', reason })
  }

  /** Stops local audio and speech synthesis now. Does not tell the server. */
  private silence(): void {
    this.playback?.flushForBargeIn()
    this.speaker?.cancel()
    this.speakCount = 0
    this.reportPlaying(this.combinedPlaying())
  }

  private combinedPlaying(): boolean {
    return (this.playback?.playing ?? false) || this.speakCount > 0
  }

  private ensurePlayback(): PcmPlaybackScheduler {
    if (!this.playback) {
      const output = (this.deps.createOutput ?? defaultOutput)()
      this.playback = new PcmPlaybackScheduler(output)
      this.playback.onChange(() => this.reportPlaying(this.combinedPlaying()))
    }
    return this.playback
  }

  /** Keeps the store and the server in step with whether audio is audible. */
  private reportPlaying(playing: boolean): void {
    useVoiceStore.getState().setTtsPlaying(playing)
    if (playing === this.reportedPlaying) return
    this.reportedPlaying = playing
    this.deps.send({
      type: 'voice.playback_status',
      playing,
      ...(playing && this.playback?.currentUtteranceSeq !== undefined
        ? { currentUtteranceSeq: this.playback.currentUtteranceSeq }
        : {}),
    })
  }

  private speak(text: string): void {
    if (!this.speaker) {
      useVoiceStore
        .getState()
        .setNotice('This browser cannot read replies aloud. Read them in the chat.')
      return
    }
    this.speakCount += 1
    this.reportPlaying(true)
    this.speaker.speak(text, {
      rate: useVoiceStore.getState().config.speed,
      onEnd: () => {
        this.speakCount = Math.max(0, this.speakCount - 1)
        this.reportPlaying(this.combinedPlaying())
      },
    })
  }

  private startBrowserListening(): void {
    const store = useVoiceStore.getState()
    const start = this.deps.recognizer ?? startBrowserRecognition
    const handle = start({
      onInterim: (text) => useVoiceStore.getState().setInterimTranscript(text),
      onFinal: (text) => {
        useVoiceStore.getState().setInterimTranscript('')
        if (text) this.deps.sendText(text)
      },
      onError: (message) =>
        useVoiceStore.getState().setNotice(`Browser speech recognition: ${message}`),
    })
    if (!handle) {
      store.setPttHeld(false)
      store.setNotice(
        'This browser has no speech recognition. Use Chrome or Edge, or type your answer.',
      )
      return
    }
    this.recognition = handle
  }

  private onVoiceError(code: string): void {
    if (!VOICE_ERROR_CODES.has(code)) return
    const store = useVoiceStore.getState()
    if (code === 'STT_UNAVAILABLE') {
      store.setSpeechInput('browser')
      store.setNotice(
        'Local speech recognition is not running, so the browser listens instead. Speak your answer again.',
      )
    } else if (code === 'TTS_UNAVAILABLE') {
      store.setSpeechOutput('browser')
      store.setNotice('Local voice output is not available, so the browser reads replies aloud.')
    } else {
      store.setNotice('Hands-free needs the voice activity model. Push to talk still works.')
    }
  }

  private forgetOldTurns(): void {
    // Only the latest turns matter for timing; a long session must not grow this map.
    if (this.turnStartedAt.size <= 8) return
    const oldest = [...this.turnStartedAt.keys()]
      .sort((a, b) => a - b)
      .slice(0, this.turnStartedAt.size - 8)
    for (const seq of oldest) this.turnStartedAt.delete(seq)
  }

  private sendConfig(): void {
    this.deps.send({ type: 'voice.configure', config: useVoiceStore.getState().config })
  }
}
