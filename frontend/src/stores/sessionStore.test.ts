import { beforeEach, describe, expect, it } from 'vitest'
import { makeInterview } from '../test/fakes'
import { elapsedAt, isClockRunning, useSessionStore } from './sessionStore'

const store = () => useSessionStore.getState()

beforeEach(() => store().reset())

function started(elapsedActiveMs = 0, at = 1_000) {
  store().setInterview(makeInterview({ elapsedActiveMs, currentPhase: 'approach' }), at)
  store().setConnection('open', at)
}

describe('the interview clock', () => {
  it('runs only while the interview is active and the socket is open', () => {
    expect(isClockRunning({ status: 'active', connection: 'open' })).toBe(true)
    expect(isClockRunning({ status: 'active', connection: 'reconnecting' })).toBe(false)
    expect(isClockRunning({ status: 'paused', connection: 'open' })).toBe(false)
    expect(isClockRunning({ status: null, connection: 'open' })).toBe(false)
  })

  it('starts from the stored elapsed time and counts up while running', () => {
    started(60_000, 1_000)
    expect(elapsedAt(store(), 1_000)).toBe(60_000)
    expect(elapsedAt(store(), 6_000)).toBe(65_000)
  })

  it('freezes without losing time when the connection drops, and resumes after', () => {
    started(0, 1_000)
    store().setConnection('reconnecting', 11_000) // 10 s were counted
    expect(elapsedAt(store(), 500_000)).toBe(10_000)
    store().setConnection('open', 600_000)
    expect(elapsedAt(store(), 605_000)).toBe(15_000)
  })

  it('freezes on pause and resumes on resume', () => {
    started(0, 0)
    store().setStatus('paused', 4_000)
    expect(elapsedAt(store(), 100_000)).toBe(4_000)
    store().setStatus('active', 100_000)
    expect(elapsedAt(store(), 101_000)).toBe(5_000)
  })

  it('takes the server value from a tick, and the phase and nudge with it', () => {
    started(0, 0)
    store().applyTick({ phase: 'code', elapsedMs: 120_000, nudge: '5 minutes remaining' }, 10_000)
    expect(store().phase).toBe('code')
    expect(store().nudge).toBe('5 minutes remaining')
    expect(elapsedAt(store(), 12_000)).toBe(122_000)
  })

  it('keeps the earlier nudge when a tick has none', () => {
    started()
    store().applyTick({ phase: 'code', elapsedMs: 1, nudge: 'Now: Code' }, 0)
    store().applyTick({ phase: 'code', elapsedMs: 2 }, 0)
    expect(store().nudge).toBe('Now: Code')
  })

  it('never counts negative time if the local clock moves backwards', () => {
    started(5_000, 10_000)
    expect(elapsedAt(store(), 1_000)).toBe(5_000)
  })
})

it('takes status and phase from the interview record', () => {
  store().setInterview(makeInterview({ status: 'paused', currentPhase: 'dry_run' }), 0)
  expect(store()).toMatchObject({ status: 'paused', phase: 'dry_run' })
})
