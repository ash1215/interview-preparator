import { describe, expect, it } from 'vitest'
import {
  INCOMPLETE_EXTENSION_MS,
  MAX_UTTERANCE_MS,
  TurnDetector,
  looksIncomplete,
  type DetectorEvent,
} from '../../src/voice/turnDetector'

const SPEECH = 0.9
const QUIET = 0.05
const WINDOW_MS = 32
/** Windows of silence before a 1350 ms hold ends (1350 / 32 rounds up to 43). */
const WINDOWS_FOR_1350 = Math.ceil(1350 / WINDOW_MS)

/** Feeds `count` windows at probability `p`. */
function feed(d: TurnDetector, p: number, count: number, playing = false): DetectorEvent[] {
  const events: DetectorEvent[] = []
  for (let i = 0; i < count; i++) events.push(...d.step(p, playing))
  return events
}

function dueOf(
  events: DetectorEvent[],
): Extract<DetectorEvent, { type: 'decide_due' }> | undefined {
  return events.find(
    (e): e is Extract<DetectorEvent, { type: 'decide_due' }> => e.type === 'decide_due',
  )
}

describe('TurnDetector: onset', () => {
  it('needs two confirmed speech windows to start, so a single click is not speech', () => {
    const d = new TurnDetector(1350)
    expect(d.step(SPEECH, false)).toEqual([])
    expect(d.step(QUIET, false)).toEqual([])
    expect(d.current).toBe('idle')
  })

  it('starts an utterance on the second confirmed window', () => {
    const d = new TurnDetector(1350)
    expect(d.step(SPEECH, false)).toEqual([])
    expect(d.step(SPEECH, false)).toEqual([{ type: 'speech_start', bargeIn: false }])
    expect(d.current).toBe('speaking')
  })
})

describe('TurnDetector: thinking pause and end of turn', () => {
  it('merges a thinking pause shorter than the silence profile into the same utterance', () => {
    const d = new TurnDetector(1350)
    feed(d, SPEECH, 10)
    // 30 windows = 960 ms of quiet, below the 1350 ms profile.
    expect(dueOf(feed(d, QUIET, 30))).toBeUndefined()
    const resumed = feed(d, SPEECH, 5)
    expect(resumed).toContainEqual({ type: 'speech_resume' })
    expect(d.current).toBe('speaking')
  })

  it('decides the answer once silence reaches the profile', () => {
    const d = new TurnDetector(1350)
    feed(d, SPEECH, 10)
    const quiet = feed(d, QUIET, WINDOWS_FOR_1350)
    const due = dueOf(quiet)
    expect(due).toBeDefined()
    // The decision comes on the last window of silence, not before.
    expect(quiet.indexOf(due!)).toBe(quiet.length - 1)
    expect(d.decide(due!.generation, false)).toBe('commit')
    expect(d.current).toBe('idle')
  })

  it('does not decide one window early', () => {
    const d = new TurnDetector(1350)
    feed(d, SPEECH, 10)
    expect(dueOf(feed(d, QUIET, WINDOWS_FOR_1350 - 1))).toBeUndefined()
  })

  it('respects a shorter silence profile (800 ms)', () => {
    const d = new TurnDetector(800)
    feed(d, SPEECH, 10)
    expect(dueOf(feed(d, QUIET, 24))).toBeUndefined() // 768 ms
    expect(dueOf(feed(d, QUIET, 1))).toBeDefined() // 800 ms
  })
})

describe('TurnDetector: incomplete clause', () => {
  it('extends the hold once by 650 ms when the transcript ends mid-thought', () => {
    const d = new TurnDetector(1350)
    feed(d, SPEECH, 10)
    const due = dueOf(feed(d, QUIET, WINDOWS_FOR_1350))!
    expect(d.decide(due.generation, true)).toBe('extend')

    const extensionWindows = Math.ceil(INCOMPLETE_EXTENSION_MS / WINDOW_MS)
    expect(dueOf(feed(d, QUIET, extensionWindows - 1))).toBeUndefined()
    const second = dueOf(feed(d, QUIET, 1))
    expect(second).toBeDefined()
    // It is extended only once: the second answer commits even if it still looks unfinished.
    expect(d.decide(second!.generation, true)).toBe('commit')
  })

  it('keeps the same utterance when the candidate continues after an extension', () => {
    const d = new TurnDetector(1350)
    feed(d, SPEECH, 10)
    const due = dueOf(feed(d, QUIET, WINDOWS_FOR_1350))!
    expect(d.decide(due.generation, true)).toBe('extend')
    expect(feed(d, SPEECH, 3)).toContainEqual({ type: 'speech_resume' })
    expect(d.current).toBe('speaking')
  })
})

describe('TurnDetector: stale decisions', () => {
  it('drops a decision whose speech resumed while it was being transcribed', () => {
    const d = new TurnDetector(1350)
    feed(d, SPEECH, 10)
    const due = dueOf(feed(d, QUIET, WINDOWS_FOR_1350))!
    feed(d, SPEECH, 2) // the candidate kept going while STT ran
    expect(d.decide(due.generation, false)).toBeNull()
    expect(d.current).toBe('speaking')
  })

  it('accepts only the decision of the current silence', () => {
    const d = new TurnDetector(1350)
    feed(d, SPEECH, 10)
    const first = dueOf(feed(d, QUIET, WINDOWS_FOR_1350))!
    feed(d, SPEECH, 2)
    const second = dueOf(feed(d, QUIET, WINDOWS_FOR_1350))!
    expect(second.generation).not.toBe(first.generation)
    expect(d.decide(first.generation, false)).toBeNull()
    expect(d.decide(second.generation, false)).toBe('commit')
  })

  it('rejects a second answer for the same silence', () => {
    const d = new TurnDetector(1350)
    feed(d, SPEECH, 10)
    const due = dueOf(feed(d, QUIET, WINDOWS_FOR_1350))!
    expect(d.decide(due.generation, false)).toBe('commit')
    expect(d.decide(due.generation, false)).toBeNull()
  })
})

describe('TurnDetector: noise and length', () => {
  it('discards an utterance with under 200 ms of speech', () => {
    const d = new TurnDetector(1350)
    feed(d, SPEECH, 3) // 96 ms of speech
    const due = dueOf(feed(d, QUIET, WINDOWS_FOR_1350))!
    expect(d.decide(due.generation, false)).toBe('noise')
  })

  it('commits an utterance with at least 200 ms of speech', () => {
    const d = new TurnDetector(1350)
    feed(d, SPEECH, 8) // 256 ms of speech
    const due = dueOf(feed(d, QUIET, WINDOWS_FOR_1350))!
    expect(d.decide(due.generation, false)).toBe('commit')
  })

  it('cuts a monologue at the maximum length and goes idle, so the rest starts a new turn', () => {
    const d = new TurnDetector(1350)
    const events = feed(d, SPEECH, Math.ceil(MAX_UTTERANCE_MS / WINDOW_MS) + 4)
    const split = events.filter((e) => e.type === 'split')
    expect(split).toHaveLength(1)
    expect(events.some((e) => e.type === 'decide_due')).toBe(false)
  })
})

describe('TurnDetector: echo guard', () => {
  it('ignores moderate probability while the AI is speaking (echo)', () => {
    const d = new TurnDetector(1350)
    expect(feed(d, 0.6, 20, true)).toEqual([])
    expect(d.current).toBe('idle')
  })

  it('needs five confirmed windows above 0.78 to barge in', () => {
    const d = new TurnDetector(1350)
    expect(feed(d, 0.9, 4, true)).toEqual([])
    expect(feed(d, 0.9, 1, true)).toEqual([{ type: 'speech_start', bargeIn: true }])
  })

  it('reports speech without playback as not a barge-in', () => {
    const d = new TurnDetector(1350)
    expect(feed(d, SPEECH, 2, false)).toEqual([{ type: 'speech_start', bargeIn: false }])
  })
})

describe('looksIncomplete', () => {
  it.each([
    ['we could use a cache because', true],
    ['the reads are the bottleneck, so', true],
    ['try a map and', true],
    ['um', true],
    ['we could use a cache.', false],
    ['use a hash map', false],
    ['', false],
    ['   ', false],
  ])('%j -> %s', (text, expected) => {
    expect(looksIncomplete(text)).toBe(expected)
  })
})
