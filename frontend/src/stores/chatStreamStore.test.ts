import { beforeEach, describe, expect, it } from 'vitest'
import { makeSessionState, makeTurn } from '../test/fakes'
import { lastTurnIndexOf, mergeTurns, useChatStreamStore } from './chatStreamStore'

const store = () => useChatStreamStore.getState()

beforeEach(() => store().reset())

describe('mergeTurns', () => {
  it('sorts by index and lets a later turn replace one with the same index', () => {
    const merged = mergeTurns(
      [makeTurn(2), makeTurn(0)],
      [makeTurn(1), makeTurn(2, { contentText: 'replaced' })],
    )
    expect(merged.map((t) => [t.turnIndex, t.contentText])).toEqual([
      [0, 'message 0'],
      [1, 'message 1'],
      [2, 'replaced'],
    ])
  })

  it('returns the same array when there is nothing to add (no needless re-render)', () => {
    const existing = [makeTurn(0)]
    expect(mergeTurns(existing, [])).toBe(existing)
  })

  it('finds the last index, or -1 for no turns', () => {
    expect(lastTurnIndexOf([])).toBe(-1)
    expect(lastTurnIndexOf([makeTurn(3), makeTurn(1)])).toBe(3)
  })
})

describe('streaming a reply', () => {
  it('builds the draft from deltas and replaces it with the saved turn', () => {
    store().aiTurnStart('t-ai')
    store().aiTextDelta('t-ai', 'Hel')
    store().aiTextDelta('t-ai', 'lo')
    expect(store().draft).toEqual({ turnId: 't-ai', text: 'Hello' })

    store().aiTurnComplete(makeTurn(0, { id: 't-ai', contentText: 'Hello' }))
    expect(store().draft).toBeNull()
    expect(store().turns.map((t) => t.contentText)).toEqual(['Hello'])
  })

  it('starts a draft from a delta when the start message was missed', () => {
    store().aiTextDelta('t-ai', 'late')
    expect(store().draft).toEqual({ turnId: 't-ai', text: 'late' })
  })

  it('ignores a delta that belongs to another reply', () => {
    store().aiTurnStart('current')
    store().aiTextDelta('current', 'a')
    store().aiTextDelta('old', 'ZZZ')
    expect(store().draft?.text).toBe('a')
  })

  it('keeps the draft when a different turn completes', () => {
    store().aiTurnStart('current')
    store().aiTurnComplete(makeTurn(0, { id: 'other' }))
    expect(store().draft?.turnId).toBe('current')
  })

  it('clears an earlier error when a new reply starts', () => {
    store().setError({ code: 'PROVIDER_FAILED', message: 'x', recoverable: true })
    store().aiTurnStart('t')
    expect(store().error).toBeNull()
  })
})

describe('stopping a reply', () => {
  it('shows the partial text as a stopped turn at the next index, until the stored one replaces it', () => {
    store().seedTurns([makeTurn(0), makeTurn(1)])
    store().aiTurnStart('t-ai')
    store().aiTextDelta('t-ai', 'Partial')
    store().aiTurnInterrupted('t-ai', 'Partial', 'int-1', 99)

    expect(store().draft).toBeNull()
    const partial = store().turns.at(-1)
    expect(partial).toMatchObject({
      id: 't-ai',
      turnIndex: 2,
      role: 'interviewer',
      contentText: 'Partial',
      interrupted: true,
    })

    // After a reconnect the saved turn arrives with the same index and replaces it.
    store().applySessionState(
      makeSessionState({
        missedTurns: [makeTurn(2, { id: 't-ai', contentText: 'Partial', interrupted: true })],
      }),
    )
    expect(store().turns).toHaveLength(3)
  })

  it('keeps nothing when the reply was stopped before any text', () => {
    store().seedTurns([makeTurn(0)])
    store().aiTurnStart('t-ai')
    store().aiTurnInterrupted('t-ai', '   ', 'int-1', 1)
    expect(store().draft).toBeNull()
    expect(store().turns).toHaveLength(1)
  })
})

describe('sending a message', () => {
  it('shows the message as pending until the server commits it', () => {
    store().setPending({ clientTurnId: 'c1', text: 'hi' })
    store().turnCommitted(makeTurn(1, { role: 'candidate', contentText: 'hi' }))
    expect(store().pending).toBeNull()
    expect(store().turns).toHaveLength(1)
  })

  it('does not clear the pending message when an interviewer turn is committed', () => {
    store().setPending({ clientTurnId: 'c1', text: 'hi' })
    store().turnCommitted(makeTurn(0, { role: 'interviewer' }))
    expect(store().pending).not.toBeNull()
  })
})

describe('applySessionState (connect and reconnect)', () => {
  it('adds the turns missed while away', () => {
    store().seedTurns([makeTurn(0)])
    store().applySessionState(makeSessionState({ missedTurns: [makeTurn(1), makeTurn(2)] }))
    expect(store().turns.map((t) => t.turnIndex)).toEqual([0, 1, 2])
  })

  it('restores a reply that is still streaming, with the text so far', () => {
    store().applySessionState(
      makeSessionState({ activeTurnId: 'live', activeStreamBuffer: 'So far' }),
    )
    expect(store().draft).toEqual({ turnId: 'live', text: 'So far' })
    store().aiTextDelta('live', ' and more')
    expect(store().draft?.text).toBe('So far and more')
  })

  it('treats a buffer-less active turn as empty text', () => {
    store().applySessionState(makeSessionState({ activeTurnId: 'live' }))
    expect(store().draft).toEqual({ turnId: 'live', text: '' })
  })

  it('drops a draft whose reply finished while the tab was away', () => {
    store().aiTurnStart('done-meanwhile')
    store().aiTextDelta('done-meanwhile', 'part')
    store().applySessionState(
      makeSessionState({
        missedTurns: [makeTurn(0, { id: 'done-meanwhile', contentText: 'part and the rest' })],
      }),
    )
    expect(store().draft).toBeNull()
    expect(store().turns[0]?.contentText).toBe('part and the rest')
  })

  it('clears the pending message when the server already saved it', () => {
    store().setPending({ clientTurnId: 'c1', text: 'my answer' })
    store().applySessionState(
      makeSessionState({
        missedTurns: [makeTurn(1, { role: 'candidate', contentText: 'my answer' })],
      }),
    )
    expect(store().pending).toBeNull()
  })

  it('keeps the pending message when the server has not seen it', () => {
    store().setPending({ clientTurnId: 'c1', text: 'my answer' })
    store().applySessionState(makeSessionState({ missedTurns: [makeTurn(0)] }))
    expect(store().pending).toEqual({ clientTurnId: 'c1', text: 'my answer' })
  })
})

it('reset() clears everything', () => {
  store().seedTurns([makeTurn(0)])
  store().setPending({ clientTurnId: 'c', text: 't' })
  store().setRejectedText('x')
  store().reset()
  expect(store()).toMatchObject({
    turns: [],
    draft: null,
    pending: null,
    error: null,
    rejectedText: null,
  })
})
