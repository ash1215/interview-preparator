// Synthetic-PCM tests for the voice controller (PLAN P10.17). A scripted VAD reads each window's
// speech probability from its first sample, so every test states exactly what the "microphone"
// hears. Nothing sleeps: the controller is drained explicitly before asserting.
import { describe, expect, it } from 'vitest'
import { VoiceSessionConfigSchema, type VoiceSessionConfig, type WsServerMessage } from '@ip/shared'
import { createLogger } from '../../src/logger'
import { FakeStt } from '../../src/voice/fakes'
import {
  VoiceController,
  type VoiceCoordinatorPort,
  type VoiceSubmission,
} from '../../src/voice/voiceController'
import {
  VoiceError,
  type SttProvider,
  type SttResult,
  type VadProvider,
  type VadStream,
  type VoiceProviders,
} from '../../src/voice/types'
import type { ClientContext } from '../../src/websocket/wsHub'

const SPEECH = 0.9
const QUIET = 0.05
const SCALE = 32767

class ScriptedStream implements VadStream {
  async score(window: Float32Array): Promise<number> {
    return window[0] ?? 0
  }
  reset(): void {}
}
const scriptedVad: VadProvider = { id: 'scripted', createStream: () => new ScriptedStream() }

/** A microphone frame of 1024 samples: two VAD windows with probabilities `p1` and `p2`. */
function frame(p1: number, p2 = p1): Int16Array {
  const pcm = new Int16Array(1024)
  pcm[0] = Math.round(p1 * SCALE)
  pcm[512] = Math.round(p2 * SCALE)
  return pcm
}

/** Frames covering `windows` VAD windows (32 ms each) at probability `p`. */
function windows(p: number, count: number): Int16Array[] {
  return Array.from({ length: Math.ceil(count / 2) }, () => frame(p))
}

/** A deferred STT: calls can be held and released, to test answers that arrive late. */
class ManualStt implements SttProvider {
  readonly id = 'manual-stt'
  calls = 0
  holdNext = false
  private pending: Array<() => void> = []

  constructor(private readonly texts: string[]) {}

  transcribe(_pcm: Int16Array): Promise<SttResult> {
    const text = this.texts[Math.min(this.calls, this.texts.length - 1)] ?? ''
    this.calls++
    if (!this.holdNext) return Promise.resolve({ text, ms: 5 })
    return new Promise((resolve) => {
      this.pending.push(() => resolve({ text, ms: 5 }))
    })
  }

  release(): void {
    for (const resolve of this.pending.splice(0)) resolve()
  }
}

interface Harness {
  controller: VoiceController
  stt: SttProvider
  broadcasts: WsServerMessage[]
  errors: Array<{ code: string; message: string }>
  submissions: VoiceSubmission[]
  coordinator: VoiceCoordinatorPort & { busy: boolean; stops: number }
  ctx: ClientContext
}

function harness(
  options: {
    stt?: SttProvider
    vad?: VadProvider | null
    config?: Partial<VoiceSessionConfig>
    sttPrompt?: string
  } = {},
): Harness {
  const stt = options.stt ?? new FakeStt('we could use a hash map')
  const broadcasts: WsServerMessage[] = []
  const errors: Array<{ code: string; message: string }> = []
  const submissions: VoiceSubmission[] = []
  const coordinator = {
    busy: false,
    stops: 0,
    async submitVoice(_ctx: ClientContext, submission: VoiceSubmission) {
      submissions.push(submission)
    },
    async stop() {
      coordinator.stops++
    },
    isBusy() {
      return coordinator.busy
    },
  }
  const ctx: ClientContext = {
    interviewId: 'interview-1',
    send: (message) => broadcasts.push(message),
    sendError: (code, message) => errors.push({ code, message }),
  }
  const providers: VoiceProviders = {
    stt,
    tts: null,
    vad: options.vad === undefined ? scriptedVad : options.vad,
  }
  const config = VoiceSessionConfigSchema.parse({
    enabled: true,
    mode: 'vad',
    ...options.config,
  })
  const controller = new VoiceController(
    {
      interviewId: 'interview-1',
      providers,
      ...(options.sttPrompt ? { sttPrompt: options.sttPrompt } : {}),
      now: Date.now,
      log: createLogger('silent'),
      broadcast: (message) => broadcasts.push(message),
      coordinator,
      flush: async () => ({ flushMs: 3 }),
    },
    config,
  )
  return { controller, stt, broadcasts, errors, submissions, coordinator, ctx }
}

/** Number of transcriptions a fake STT has run (`FakeStt` keeps records, `ManualStt` a counter). */
function sttCalls(stt: SttProvider): number {
  const calls: unknown = (stt as unknown as { calls: unknown }).calls
  return Array.isArray(calls) ? calls.length : Number(calls)
}

/** Yields to the event loop until `condition` holds (bounded; no wall-clock waits). */
async function until(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 1000 && !condition(); i++) {
    await new Promise((resolve) => setImmediate(resolve))
  }
  expect(condition()).toBe(true)
}

function feedAll(h: Harness, frames: Int16Array[]): void {
  for (const pcm of frames) h.controller.onMic(h.ctx, pcm)
}

describe('VoiceController: hands-free turns', () => {
  it('merges a thinking pause shorter than the silence profile into one answer', async () => {
    const h = harness()
    feedAll(h, [
      ...windows(SPEECH, 10),
      ...windows(QUIET, 30), // 960 ms: a thinking pause
      ...windows(SPEECH, 10),
      ...windows(QUIET, 60),
    ])
    await h.controller.drain()
    expect(sttCalls(h.stt)).toBe(1) // transcribed once, at the real end of the answer
    expect(h.submissions).toHaveLength(1)
    expect(h.submissions[0]?.text).toBe('we could use a hash map')
  })

  it('submits an answer at the end of speech, with STT and flush timings', async () => {
    const h = harness()
    feedAll(h, [...windows(SPEECH, 20), ...windows(QUIET, 50)])
    await h.controller.drain()
    expect(h.submissions).toEqual([
      {
        clientTurnId: expect.any(String),
        text: 'we could use a hash map',
        whiteboardPngBase64: undefined,
        metrics: { sttMs: 12, flushMs: 3 },
      },
    ])
    expect(h.broadcasts).toContainEqual({
      type: 'voice.transcript',
      interim: false,
      text: 'we could use a hash map',
    })
  })

  it('waits for the rest of an answer that ends in "because", then commits it', async () => {
    const h = harness({
      stt: new FakeStt(
        'we could cache results because',
        'we could cache results because the reads dominate',
      ),
    })
    feedAll(h, [...windows(SPEECH, 20), ...windows(QUIET, 43)])
    await h.controller.drain()
    expect(h.submissions).toHaveLength(0) // unfinished: the hold was extended, nothing submitted yet

    // The candidate stays quiet for the extension (650 ms), then the answer is complete.
    feedAll(h, windows(QUIET, 22))
    await h.controller.drain()
    expect(h.submissions.map((s) => s.text)).toEqual([
      'we could cache results because the reads dominate',
    ])
    expect(sttCalls(h.stt)).toBe(2)
  })

  it('drops an answer that was still being transcribed when the candidate spoke again', async () => {
    const stt = new ManualStt(['we could use a hash map', 'we could use a hash map instead'])
    const h = harness({ stt })
    stt.holdNext = true
    feedAll(h, [...windows(SPEECH, 20), ...windows(QUIET, 43)])
    await h.controller.flushFrames()
    await until(() => sttCalls(stt) === 1) // the STT for that silence has started and is held

    feedAll(h, windows(SPEECH, 6)) // the candidate keeps going: that answer is stale
    await h.controller.flushFrames()
    stt.holdNext = false
    stt.release()
    await h.controller.drain()
    expect(h.submissions).toHaveLength(0)

    feedAll(h, windows(QUIET, 50))
    await h.controller.drain()
    expect(h.submissions).toHaveLength(1)
    expect(h.submissions[0]?.text).toBe('we could use a hash map instead')
  })

  it('discards a click that has less than 200 ms of speech', async () => {
    const h = harness({ stt: new FakeStt('uh') })
    feedAll(h, [...windows(SPEECH, 4), ...windows(QUIET, 50)])
    await h.controller.drain()
    expect(h.submissions).toHaveLength(0)
  })

  it('cuts a monologue at the maximum length and commits what was said', async () => {
    const h = harness({ stt: new FakeStt('a long answer') })
    feedAll(h, windows(SPEECH, 1880))
    await h.controller.drain()
    expect(h.submissions.map((s) => s.text)).toEqual(['a long answer'])
  })

  it('reports a transcription failure and keeps listening', async () => {
    const stt = new FakeStt('never used')
    stt.fail(new VoiceError('STT_UNAVAILABLE', 'speech-to-text is not reachable'))
    const h = harness({ stt })
    feedAll(h, [...windows(SPEECH, 20), ...windows(QUIET, 50)])
    await h.controller.drain()
    expect(h.submissions).toHaveLength(0)
    expect(h.broadcasts).toContainEqual(
      expect.objectContaining({ type: 'error', code: 'STT_UNAVAILABLE', recoverable: true }),
    )
  })

  it('reports that hands-free needs the VAD model when it is not installed', () => {
    const h = harness({ vad: null })
    expect(h.errors).toEqual([])
    expect(h.broadcasts).toContainEqual(
      expect.objectContaining({ type: 'error', code: 'VAD_UNAVAILABLE', recoverable: true }),
    )
  })

  it('ignores microphone audio while voice is disabled', async () => {
    const h = harness({ config: { enabled: false } })
    feedAll(h, [...windows(SPEECH, 20), ...windows(QUIET, 50)])
    await h.controller.drain()
    expect(sttCalls(h.stt)).toBe(0)
  })

  it('keeps the pre-speech audio so the first syllable is not clipped', async () => {
    const stt = new FakeStt('hello')
    const h = harness({ stt })
    feedAll(h, [...windows(QUIET, 40), ...windows(SPEECH, 20), ...windows(QUIET, 50)])
    await h.controller.drain()
    expect(h.submissions).toHaveLength(1)
    // 10 windows of pre-roll (320 ms) + the speech + the silence that ended it, transcribed as one clip.
    expect(h.submissions[0]?.text).toBe('hello')
  })
})

describe('VoiceController: barge-in and the echo guard', () => {
  it('ignores moderate probability while the AI is speaking, so the echo does not stop the reply', async () => {
    const h = harness()
    h.controller.playbackStatus(true)
    feedAll(h, windows(0.6, 20))
    await h.controller.drain()
    expect(h.coordinator.stops).toBe(0)
  })

  it('stops the reply once the candidate clearly talks over the AI voice', async () => {
    const h = harness()
    h.controller.playbackStatus(true)
    feedAll(h, windows(0.9, 10))
    await h.controller.drain()
    expect(h.coordinator.stops).toBeGreaterThanOrEqual(1)
  })

  it('stops an unfinished reply when the candidate starts speaking', async () => {
    const h = harness()
    h.coordinator.busy = true
    feedAll(h, windows(SPEECH, 4))
    await h.controller.drain()
    expect(h.coordinator.stops).toBeGreaterThanOrEqual(1)
  })

  it('does not stop anything when the candidate is quiet', async () => {
    const h = harness()
    h.coordinator.busy = true
    feedAll(h, windows(QUIET, 20))
    await h.controller.drain()
    expect(h.coordinator.stops).toBe(0)
  })
})

describe('VoiceController: push-to-talk', () => {
  it('sends the buffered answer with the editor state that came with the commit', async () => {
    const h = harness({ config: { mode: 'ptt' } })
    h.controller.pttStart(h.ctx)
    // Push-to-talk ignores VAD: even quiet audio is buffered while the button is held.
    feedAll(h, windows(QUIET, 20))
    h.controller.pttCommit(h.ctx, { whiteboardPngBase64: 'iVBORw0KGgo=' })
    await h.controller.drain()
    expect(h.submissions).toEqual([
      expect.objectContaining({
        text: 'we could use a hash map',
        whiteboardPngBase64: 'iVBORw0KGgo=',
        metrics: { sttMs: 12 },
      }),
    ])
  })

  it('tells the candidate when nothing was recorded', () => {
    const h = harness({ config: { mode: 'ptt' } })
    h.controller.pttStart(h.ctx)
    h.controller.pttCommit(h.ctx, {})
    expect(h.errors).toEqual([expect.objectContaining({ code: 'VALIDATION_ERROR' })])
  })

  it('says nothing was heard when the transcript is empty, without an AI turn', async () => {
    const h = harness({ config: { mode: 'ptt' }, stt: new FakeStt('   ') })
    h.controller.pttStart(h.ctx)
    feedAll(h, windows(SPEECH, 10))
    h.controller.pttCommit(h.ctx, {})
    await h.controller.drain()
    expect(h.submissions).toHaveLength(0)
    expect(h.errors).toEqual([expect.objectContaining({ code: 'VALIDATION_ERROR' })])
  })

  it('does not run the hands-free detector in push-to-talk mode', async () => {
    const h = harness({ config: { mode: 'ptt' } })
    feedAll(h, [...windows(SPEECH, 20), ...windows(QUIET, 50)])
    await h.controller.drain()
    expect(sttCalls(h.stt)).toBe(0)
  })
})

describe('VoiceController: settings', () => {
  it('passes the stored STT prompt to every transcription', async () => {
    const stt = new FakeStt('answer')
    const h = harness({ stt, sttPrompt: 'Software engineering interview.' })
    h.controller.pttStart(h.ctx)
    feedAll(h, windows(SPEECH, 10))
    h.controller.pttCommit(h.ctx, {})
    await h.controller.drain()
    expect(stt.calls[0]?.prompt).toBe('Software engineering interview.')
  })

  it('applies a new silence profile without a restart', async () => {
    const h = harness({ config: { vadSilenceMs: 800 } })
    h.controller.configure(
      VoiceSessionConfigSchema.parse({ enabled: true, mode: 'vad', vadSilenceMs: 2200 }),
    )
    // 800 ms of silence no longer ends the answer under the 2200 ms profile.
    feedAll(h, [...windows(SPEECH, 20), ...windows(QUIET, 40)])
    await h.controller.drain()
    expect(h.submissions).toHaveLength(0)
  })
})
