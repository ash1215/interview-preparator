import { describe, expect, it } from 'vitest'
import { InterviewClock } from '../../src/orchestrator/interviewClock'
import { FakeClock } from '../support/manualScheduler'

function clockAt(elapsedActiveMs = 0, lastResumedAt: number | null = null) {
  const time = new FakeClock(10_000)
  return { time, clock: new InterviewClock({ elapsedActiveMs, lastResumedAt }, time.now) }
}

describe('InterviewClock', () => {
  it('counts nothing while stopped', () => {
    const { time, clock } = clockAt(5_000)
    time.advance(60_000)
    expect(clock.elapsed()).toBe(5_000)
    expect(clock.running).toBe(false)
  })

  it('counts running time on top of what was stored', () => {
    const { time, clock } = clockAt(5_000)
    expect(clock.start()).toBe(true)
    time.advance(2_000)
    expect(clock.elapsed()).toBe(7_000)
  })

  it('keeps the total across a pause and a resume, without the time away', () => {
    const { time, clock } = clockAt()
    clock.start()
    time.advance(1_000)
    expect(clock.stop()).toBe(true)
    time.advance(60_000)
    expect(clock.elapsed()).toBe(1_000)
    clock.start()
    time.advance(500)
    expect(clock.elapsed()).toBe(1_500)
  })

  it('treats a repeated start or stop as no change', () => {
    const { clock } = clockAt()
    expect(clock.stop()).toBe(false)
    expect(clock.start()).toBe(true)
    expect(clock.start()).toBe(false)
    expect(clock.stop()).toBe(true)
    expect(clock.stop()).toBe(false)
  })

  it('does not count time since a stored resume, because the server may have been down', () => {
    // A previous process died while running; `lastResumedAt` is stale.
    const { time, clock } = clockAt(3_000, 1_000)
    time.advance(5_000)
    expect(clock.running).toBe(false)
    expect(clock.elapsed()).toBe(3_000)
  })

  it('checkpoints a running clock so a crash loses only the time since the checkpoint', () => {
    const { time, clock } = clockAt()
    clock.start()
    time.advance(4_000)
    expect(clock.checkpoint()).toEqual({ elapsedActiveMs: 4_000, lastResumedAt: 14_000 })
    time.advance(1_000)
    expect(clock.elapsed()).toBe(5_000)
  })

  it('checkpoints a stopped clock with no resume time', () => {
    const { clock } = clockAt(2_000)
    expect(clock.checkpoint()).toEqual({ elapsedActiveMs: 2_000, lastResumedAt: null })
  })

  it('never goes backwards if the wall clock does', () => {
    const { time, clock } = clockAt()
    clock.start()
    time.advance(-5_000)
    expect(clock.elapsed()).toBe(0)
  })
})
