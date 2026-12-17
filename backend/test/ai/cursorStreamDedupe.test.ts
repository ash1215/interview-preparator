// Rules checked against real Cursor captures (see __fixtures__/cursor-*.ndjson).
import { describe, expect, it } from 'vitest'
import { extractCursorTextDelta, extractCursorThinkingDelta } from '../../src/ai/cursorStreamDedupe'
import { fixtureLines } from './support/fakeChild'

function events(name: string): Array<Record<string, unknown>> {
  return fixtureLines(name).map((line) => JSON.parse(line) as Record<string, unknown>)
}

function liveTextOf(name: string): string {
  return events(name)
    .map((event) => extractCursorTextDelta(event) ?? '')
    .join('')
}

describe('extractCursorTextDelta', () => {
  it('reads a live delta (timestamp present, model_call_id absent)', () => {
    const live = {
      type: 'assistant',
      message: { role: 'assistant', content: [{ type: 'text', text: 'Hi' }] },
      timestamp_ms: 1,
    }
    expect(extractCursorTextDelta(live)).toBe('Hi')
  })

  it('skips a pre-tool buffered flush (both timestamp_ms and model_call_id)', () => {
    const flush = {
      type: 'assistant',
      message: { role: 'assistant', content: [{ type: 'text', text: 'Hi' }] },
      timestamp_ms: 1,
      model_call_id: 'call-1',
    }
    expect(extractCursorTextDelta(flush)).toBeNull()
  })

  it('skips an end-of-turn full message (no timestamp_ms)', () => {
    const endFlush = {
      type: 'assistant',
      message: { role: 'assistant', content: [{ type: 'text', text: 'Hi' }] },
    }
    expect(extractCursorTextDelta(endFlush)).toBeNull()
  })

  it('ignores non-assistant events and empty text', () => {
    expect(extractCursorTextDelta({ type: 'user', timestamp_ms: 1 })).toBeNull()
    expect(
      extractCursorTextDelta({ type: 'assistant', timestamp_ms: 1, message: { content: [] } }),
    ).toBeNull()
  })
})

describe('extractCursorThinkingDelta', () => {
  it('reads thinking deltas and ignores the completed marker', () => {
    expect(extractCursorThinkingDelta({ type: 'thinking', subtype: 'delta', text: 'hm' })).toBe(
      'hm',
    )
    expect(extractCursorThinkingDelta({ type: 'thinking', subtype: 'completed' })).toBeNull()
  })
})

describe('real Cursor captures', () => {
  it('a turn with a pre-tool flush streams each sentence once', () => {
    const text = liveTextOf('cursor-flush-turn.ndjson')
    expect(text).toBe(
      "I'll check notes.txt now.\n" + 'The codename in `notes.txt` is **ORCHID-9**.',
    )
  })

  it('the pre-tool flush line is present in the capture and is the one being skipped', () => {
    const flush = events('cursor-flush-turn.ndjson').filter(
      (event) => event.type === 'assistant' && 'model_call_id' in event,
    )
    expect(flush.length).toBeGreaterThan(0)
    for (const event of flush) expect(extractCursorTextDelta(event)).toBeNull()
  })

  it('a plain text turn streams its full reply without the end-of-turn repeat', () => {
    const all = events('cursor-text-turn.ndjson')
    const result = all.find((event) => event.type === 'result')
    expect(typeof result?.result).toBe('string')
    expect(liveTextOf('cursor-text-turn.ndjson')).toBe(result?.result)
  })

  it('a tool-using turn reports no model_call_id on live deltas', () => {
    const live = events('cursor-tool-turn.ndjson').filter(
      (event) => extractCursorTextDelta(event) !== null,
    )
    expect(live.length).toBeGreaterThan(0)
    for (const event of live) expect('model_call_id' in event).toBe(false)
  })
})
