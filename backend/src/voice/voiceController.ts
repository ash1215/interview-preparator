// One per interview: turns microphone PCM into candidate turns (DESIGN §9.3, PLAN P10.5, P10.12–P10.14).
// Two input paths share the same downstream:
//   - push-to-talk: the browser says when the candidate starts and stops; the buffered PCM goes to STT;
//   - hands-free: Silero VAD marks speech; the turn detector decides when an answer is complete; on
//     `decide_due` the STT and the workspace flush run in parallel, and the answer is submitted.
// The controller never awaits the AI turn: a reply can take minutes, and mic frames must keep flowing.
import { randomUUID } from 'node:crypto'
import type { ErrorCode, VoiceSessionConfig, WorkspacePatch, WsServerMessage } from '@ip/shared'
import type { Logger } from '../logger'
import type { ClientContext } from '../websocket/wsHub'
import { concatInt16 } from './wav'
import { looksIncomplete, TurnDetector, type DetectorEvent } from './turnDetector'
import {
  VAD_WINDOW_SAMPLES,
  VoiceError,
  type SttResult,
  type VadStream,
  type VoiceProviders,
} from './types'

/** Windows kept before speech starts, so the first syllable is not clipped (320 ms). */
export const PRE_SPEECH_WINDOWS = 10

export interface VoiceSubmission {
  clientTurnId: string
  text: string
  /** Push-to-talk sends the editor state with the commit; hands-free flushes it first. */
  patch?: WorkspacePatch
  whiteboardPngBase64?: string
  metrics: { sttMs?: number; flushMs?: number }
}

/** What the controller needs from the interview's coordinator. */
export interface VoiceCoordinatorPort {
  /** Hands the answer over as a candidate turn. Resolves when the AI turn has ended. */
  submitVoice(ctx: ClientContext, submission: VoiceSubmission): Promise<void>
  /** Ends the AI reply in flight and any speech still playing for it. */
  stop(): Promise<void>
  isBusy(): boolean
}

export interface VoiceFlushResult {
  flushMs: number
  whiteboardPngBase64?: string
}

export interface VoiceControllerDeps {
  interviewId: string
  providers: VoiceProviders
  /** Vocabulary prompt for STT (CS terms). */
  sttPrompt?: string
  now: () => number
  log: Logger
  /** Sends to every tab of the interview. */
  broadcast: (message: WsServerMessage) => void
  coordinator: VoiceCoordinatorPort
  /** Asks the open tabs for their editor and whiteboard state, bounded by the flush deadline. */
  flush: () => Promise<VoiceFlushResult>
}

interface Transcribed {
  stt: SttResult
  flush: VoiceFlushResult
}

export class VoiceController {
  private settings: VoiceSessionConfig
  private detector: TurnDetector | undefined
  private stream: VadStream | undefined
  /** Last windows of silence, kept so speech onset is not clipped. */
  private ring: Int16Array[] = []
  /** The audio of the utterance in progress, or `null` when no utterance is open. */
  private utterance: Int16Array[] | null = null
  private carry = new Int16Array(0)
  private ptt: Int16Array[] | null = null
  private playing = false
  private lastVadState: string = 'idle'
  private chain: Promise<void> = Promise.resolve()
  private readonly inFlight = new Set<Promise<void>>()
  private lastCtx: ClientContext | undefined
  private disposed = false

  constructor(
    private readonly deps: VoiceControllerDeps,
    config: VoiceSessionConfig,
  ) {
    this.settings = config
    this.applyConfig(config)
  }

  get config(): VoiceSessionConfig {
    return this.settings
  }

  /** Applies new settings from `voice.configure`. Changing the silence profile ends the utterance. */
  configure(config: VoiceSessionConfig): void {
    this.applyConfig(config)
  }

  /** `voice.playback_status`: the AI voice is coming out of the speakers (echo guard). */
  playbackStatus(playing: boolean): void {
    this.playing = playing
  }

  /** `voice.ptt_start`: the candidate started holding the talk button. */
  pttStart(ctx: ClientContext): void {
    this.lastCtx = ctx
    this.ptt = []
  }

  /**
   * `voice.ptt_commit`: the candidate released the talk button. The buffered audio goes to STT and
   * the answer is submitted with the editor state the browser sent along.
   */
  pttCommit(
    ctx: ClientContext,
    input: { patch?: WorkspacePatch; whiteboardPngBase64?: string },
  ): void {
    this.lastCtx = ctx
    const chunks = this.ptt ?? []
    this.ptt = null
    if (chunks.length === 0) {
      ctx.sendError(
        'VALIDATION_ERROR',
        'No audio was recorded. Hold the talk button and speak.',
        true,
      )
      return
    }
    // Frames arrive before the commit on the same socket, so `chunks` already holds all of them.
    this.track(this.pushToTalk(ctx, concatInt16(chunks), input))
  }

  /** One mic frame: 16 kHz mono Int16 PCM from the browser. */
  onMic(ctx: ClientContext, pcm: Int16Array): void {
    if (!this.settings.enabled || this.disposed) return
    this.lastCtx = ctx
    if (this.ptt) this.ptt.push(pcm)
    if (this.detector && this.stream) this.enqueue(() => this.feed(pcm))
  }

  /** Resolves when every mic frame queued so far has been run through the detector. */
  async flushFrames(): Promise<void> {
    await this.chain
  }

  /** Resolves when every frame is processed and every answer in flight has settled. For tests. */
  async drain(): Promise<void> {
    for (;;) {
      await this.chain
      if (this.inFlight.size === 0) return
      await Promise.allSettled([...this.inFlight])
    }
  }

  /** Forgets everything in progress. Called when the interview ends or the socket set is gone. */
  dispose(): void {
    this.disposed = true
    this.detector = undefined
    this.stream?.reset()
    this.stream = undefined
    this.utterance = null
    this.ring = []
    this.ptt = null
    this.carry = new Int16Array(0)
  }

  // ── Hands-free ────────────────────────────────────────────────────────────

  private applyConfig(config: VoiceSessionConfig): void {
    const previous = this.settings
    this.settings = config
    const hands = config.enabled && config.mode === 'vad'
    if (!hands) {
      this.detector = undefined
      this.stream?.reset()
      this.stream = undefined
      this.utterance = null
      this.ring = []
      this.carry = new Int16Array(0)
      return
    }
    if (!this.deps.providers.vad) {
      this.detector = undefined
      this.broadcastError(
        'VAD_UNAVAILABLE',
        'Hands-free listening needs the voice-activity model. Use push-to-talk, or run scripts/setup-voice.sh.',
      )
      return
    }
    if (!this.detector || previous.vadSilenceMs !== config.vadSilenceMs) {
      this.detector = new TurnDetector(config.vadSilenceMs)
      this.utterance = null
      this.ring = []
    }
    if (!this.stream) this.stream = this.deps.providers.vad.createStream()
  }

  private async feed(pcm: Int16Array): Promise<void> {
    const data = this.carry.length > 0 ? concatInt16([this.carry, pcm]) : pcm
    let offset = 0
    while (offset + VAD_WINDOW_SAMPLES <= data.length && !this.disposed) {
      await this.processWindow(data.slice(offset, offset + VAD_WINDOW_SAMPLES))
      offset += VAD_WINDOW_SAMPLES
    }
    this.carry = data.slice(offset)
  }

  private async processWindow(window: Int16Array): Promise<void> {
    const detector = this.detector
    const stream = this.stream
    if (!detector || !stream) return
    const float = new Float32Array(window.length)
    for (let i = 0; i < window.length; i++) float[i] = (window[i] ?? 0) / 32768
    const probability = await stream.score(float)
    if (this.detector !== detector || this.disposed) return // reconfigured during the await

    const events = detector.step(probability, this.playing)
    this.keepAudio(window, events)
    for (const event of events) this.onDetectorEvent(event)

    const state = detector.current
    if (state !== this.lastVadState) {
      this.lastVadState = state
      this.deps.broadcast({ type: 'voice.vad_status', state, speechProb: probability })
    }
  }

  /** Appends the window to the open utterance, or to the pre-speech ring when none is open. */
  private keepAudio(window: Int16Array, events: DetectorEvent[]): void {
    if (events.some((e) => e.type === 'speech_start')) {
      this.utterance = [...this.ring, window]
      this.ring = []
      return
    }
    if (this.utterance !== null) {
      this.utterance.push(window)
      return
    }
    this.ring.push(window)
    if (this.ring.length > PRE_SPEECH_WINDOWS) this.ring.shift()
  }

  private onDetectorEvent(event: DetectorEvent): void {
    if (event.type === 'speech_start') {
      // Speech over a reply (or over speech that is still playing) stops the reply: barge-in.
      if (event.bargeIn || this.deps.coordinator.isBusy()) {
        void this.deps.coordinator.stop().catch((err: unknown) => {
          this.deps.log.warn({ err, interviewId: this.deps.interviewId }, 'barge-in stop failed')
        })
      }
      return
    }
    if (event.type === 'decide_due') {
      const detector = this.detector
      if (detector) this.track(this.decideUtterance(detector, event.generation))
      return
    }
    if (event.type === 'split') {
      // Too long to wait for a pause: commit what there is and keep listening.
      const pcm = concatInt16(this.utterance ?? [])
      this.utterance = null
      this.track(this.commitSplit(pcm))
    }
  }

  /** Answers a `decide_due`: transcribe, ask the detector whether the answer is complete, then submit. */
  private async decideUtterance(detector: TurnDetector, generation: number): Promise<void> {
    const pcm = concatInt16(this.utterance ?? [])
    let result: Transcribed
    try {
      result = await this.transcribeAndFlush(pcm)
    } catch (err) {
      // The utterance is lost; the candidate can speak again. Only drop it if it is still current.
      if (detector.decide(generation, false) !== null) this.utterance = null
      this.report(err)
      return
    }
    if (this.detector !== detector || this.disposed) return

    const text = result.stt.text.trim()
    const decision = detector.decide(generation, looksIncomplete(text))
    if (decision === null) return // speech resumed while this answer was transcribed: stale
    if (decision === 'extend') {
      this.deps.broadcast({ type: 'voice.transcript', interim: true, text })
      return
    }
    this.utterance = null
    if (decision === 'commit') this.submitTranscript(text, result)
  }

  private async commitSplit(pcm: Int16Array): Promise<void> {
    try {
      const result = await this.transcribeAndFlush(pcm)
      this.submitTranscript(result.stt.text.trim(), result)
    } catch (err) {
      this.report(err)
    }
  }

  private submitTranscript(text: string, result: Transcribed): void {
    const ctx = this.lastCtx
    if (text === '' || !ctx) return
    this.deps.broadcast({ type: 'voice.transcript', interim: false, text })
    void this.deps.coordinator
      .submitVoice(ctx, {
        clientTurnId: randomUUID(),
        text,
        whiteboardPngBase64: result.flush.whiteboardPngBase64,
        metrics: { sttMs: Math.round(result.stt.ms), flushMs: Math.round(result.flush.flushMs) },
      })
      .catch((err: unknown) => {
        this.deps.log.error({ err, interviewId: this.deps.interviewId }, 'voice submit failed')
      })
  }

  // ── Push-to-talk ──────────────────────────────────────────────────────────

  private async pushToTalk(
    ctx: ClientContext,
    pcm: Int16Array,
    input: { patch?: WorkspacePatch; whiteboardPngBase64?: string },
  ): Promise<void> {
    let stt: SttResult
    try {
      stt = await this.transcribe(pcm)
    } catch (err) {
      this.report(err)
      return
    }
    const text = stt.text.trim()
    if (text === '') {
      ctx.sendError(
        'VALIDATION_ERROR',
        'Nothing was heard. Try again, closer to the microphone.',
        true,
      )
      return
    }
    this.deps.broadcast({ type: 'voice.transcript', interim: false, text })
    void this.deps.coordinator
      .submitVoice(ctx, {
        clientTurnId: randomUUID(),
        text,
        ...(input.patch ? { patch: input.patch } : {}),
        ...(input.whiteboardPngBase64 ? { whiteboardPngBase64: input.whiteboardPngBase64 } : {}),
        metrics: { sttMs: Math.round(stt.ms) },
      })
      .catch((err: unknown) => {
        this.deps.log.error({ err, interviewId: this.deps.interviewId }, 'voice submit failed')
      })
  }

  // ── Shared ────────────────────────────────────────────────────────────────

  /** STT and the workspace flush run in parallel (PLAN P10.14). */
  private async transcribeAndFlush(pcm: Int16Array): Promise<Transcribed> {
    const [stt, flush] = await Promise.all([this.transcribe(pcm), this.deps.flush()])
    return { stt, flush }
  }

  private transcribe(pcm: Int16Array): Promise<SttResult> {
    return this.deps.providers.stt.transcribe(pcm, { prompt: this.deps.sttPrompt })
  }

  private enqueue(task: () => Promise<void>): void {
    this.chain = this.chain.then(task).catch((err: unknown) => {
      this.deps.log.error({ err, interviewId: this.deps.interviewId }, 'mic processing failed')
    })
  }

  /** Keeps a background step visible to `drain` until it settles. */
  private track(work: Promise<void>): void {
    const settled: Promise<void> = work
      .catch((err: unknown) => {
        this.deps.log.error({ err, interviewId: this.deps.interviewId }, 'voice step failed')
      })
      .finally(() => {
        this.inFlight.delete(settled)
      })
    this.inFlight.add(settled)
  }

  private report(err: unknown): void {
    if (err instanceof VoiceError) this.broadcastError(err.code, err.message)
    else this.broadcastError('INTERNAL_ERROR', `voice input failed: ${String(err)}`)
    this.deps.log.warn({ err, interviewId: this.deps.interviewId }, 'voice step failed')
  }

  private broadcastError(code: ErrorCode, message: string): void {
    this.deps.broadcast({ type: 'error', code, message, recoverable: true })
  }
}
