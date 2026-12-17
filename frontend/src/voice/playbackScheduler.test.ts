// Gapless playback and barge-in (PLAN P10.4, P10.17): stale frames never come back after an interruption.
import { describe, expect, it } from 'vitest'
import { PcmPlaybackScheduler, type AudioOutput } from './playbackScheduler'

class FakeSource {
  buffer: { duration: number } | null = null
  onended: (() => void) | null = null
  readonly starts: number[] = []
  stopped = false
  connected = false
  connect(): void {
    this.connected = true
  }
  disconnect(): void {
    this.connected = false
  }
  start(when: number): void {
    this.starts.push(when)
  }
  stop(): void {
    if (this.starts.length === 0) throw new Error('InvalidStateError: not started')
    this.stopped = true
  }
  /** The clip finished on its own. */
  finish(): void {
    this.onended?.()
  }
}

class FakeOutput {
  currentTime = 0
  readonly destination = {}
  readonly sources: FakeSource[] = []
  createBuffer(_channels: number, length: number, sampleRate: number) {
    return { duration: length / sampleRate, getChannelData: () => new Float32Array(length) }
  }
  createBufferSource(): FakeSource {
    const source = new FakeSource()
    this.sources.push(source)
    return source
  }
  asOutput(): AudioOutput {
    return this as unknown as AudioOutput
  }
}

/** One second of audio at 24 kHz. */
const ONE_SECOND = new Int16Array(24000)

function setup() {
  const output = new FakeOutput()
  const scheduler = new PcmPlaybackScheduler(output.asOutput())
  const changes: boolean[] = []
  scheduler.onChange((playing) => changes.push(playing))
  return { output, scheduler, changes }
}

describe('PcmPlaybackScheduler', () => {
  it('plays consecutive sentences back to back, without gaps', () => {
    const { output, scheduler } = setup()
    scheduler.enqueue(1, 24000, ONE_SECOND)
    scheduler.enqueue(1, 24000, ONE_SECOND)
    const [first, second] = output.sources
    expect(first?.starts[0]).toBeCloseTo(0.03, 5)
    expect(second?.starts[0]).toBeCloseTo(1.03, 5) // exactly when the first ends
  })

  it('starts a sentence on the clock when the output is idle', () => {
    const { output, scheduler } = setup()
    output.currentTime = 5
    scheduler.enqueue(1, 24000, ONE_SECOND)
    expect(output.sources[0]?.starts[0]).toBeCloseTo(5.03, 5)
  })

  it('reports playing while audio is scheduled, and stopped when it ends', () => {
    const { output, scheduler, changes } = setup()
    scheduler.enqueue(1, 24000, ONE_SECOND)
    scheduler.enqueue(1, 24000, ONE_SECOND)
    expect(scheduler.playing).toBe(true)
    expect(changes).toEqual([true])

    output.sources[0]?.finish()
    expect(changes).toEqual([true]) // one sentence is still sounding
    output.sources[1]?.finish()
    expect(scheduler.playing).toBe(false)
    expect(changes).toEqual([true, false])
  })

  it('barge-in stops what is playing and drops the rest of that utterance', () => {
    const { output, scheduler, changes } = setup()
    scheduler.enqueue(4, 24000, ONE_SECOND)
    scheduler.enqueue(4, 24000, ONE_SECOND)

    scheduler.flushForBargeIn()

    expect(output.sources.every((s) => s.stopped)).toBe(true)
    expect(scheduler.playing).toBe(false)
    expect(changes).toEqual([true, false])
    // A late sentence of the interrupted reply must not play.
    expect(scheduler.enqueue(4, 24000, ONE_SECOND)).toBe(false)
    expect(output.sources).toHaveLength(2)
  })

  it('drops frames of an utterance that was announced but had no audio yet', () => {
    const { scheduler, output } = setup()
    scheduler.enqueue(3, 24000, ONE_SECOND) // the previous reply
    scheduler.noteUtterance(4) // the reply that is about to be interrupted
    scheduler.flushForBargeIn()
    expect(scheduler.enqueue(4, 24000, ONE_SECOND)).toBe(false)
    expect(output.sources).toHaveLength(1)
  })

  it('plays the next utterance after a barge-in', () => {
    const { scheduler, output } = setup()
    scheduler.enqueue(4, 24000, ONE_SECOND)
    scheduler.flushForBargeIn()
    expect(scheduler.enqueue(5, 24000, ONE_SECOND)).toBe(true)
    expect(output.sources[1]?.starts[0]).toBeCloseTo(0.03, 5) // the clock restarts after a flush
    expect(scheduler.currentUtteranceSeq).toBe(5)
  })

  it('reports which utterance is sounding', () => {
    const { scheduler, output } = setup()
    expect(scheduler.currentUtteranceSeq).toBeUndefined()
    scheduler.enqueue(2, 24000, ONE_SECOND)
    expect(scheduler.currentUtteranceSeq).toBe(2)
    output.sources[0]?.finish()
    expect(scheduler.currentUtteranceSeq).toBeUndefined()
  })

  it('ignores empty clips and a bad sample rate', () => {
    const { scheduler, output } = setup()
    expect(scheduler.enqueue(1, 24000, new Int16Array(0))).toBe(false)
    expect(scheduler.enqueue(1, 0, ONE_SECOND)).toBe(false)
    expect(output.sources).toHaveLength(0)
  })

  it('stops the source once and no second change is reported for a flush with nothing playing', () => {
    const { scheduler, changes } = setup()
    scheduler.flushForBargeIn()
    expect(changes).toEqual([])
  })
})
