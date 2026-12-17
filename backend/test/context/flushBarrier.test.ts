import { beforeEach, describe, expect, it } from 'vitest'
import { emptyWorkspaceState, type WsServerMessage } from '@ip/shared'
import { FLUSH_TIMEOUT_MS, FlushBarrier } from '../../src/context/flushBarrier'
import { LiveWorkspaceCache } from '../../src/context/liveWorkspaceCache'
import { createTestDb, seedInterview } from '../db/helpers'
import { ManualScheduler } from '../support/manualScheduler'

let scheduler: ManualScheduler
let cache: LiveWorkspaceCache
let barrier: FlushBarrier
let sent: WsServerMessage[]
let interviewId: string

beforeEach(() => {
  const db = createTestDb()
  interviewId = seedInterview(db).id
  scheduler = new ManualScheduler()
  cache = new LiveWorkspaceCache({ repos: db.repos, initialState: () => emptyWorkspaceState() })
  let n = 0
  barrier = new FlushBarrier({ cache, scheduler, newId: () => `flush-${++n}` })
  sent = []
})

const send = (message: WsServerMessage) => sent.push(message)

describe('FlushBarrier', () => {
  it('asks the browser to flush, with the deadline and whether a PNG is needed', () => {
    void barrier.request(interviewId, send, { needWhiteboardPng: true })
    expect(sent).toEqual([
      {
        type: 'workspace.request_flush',
        turnId: 'flush-1',
        needWhiteboardPng: true,
        deadlineMs: FLUSH_TIMEOUT_MS,
      },
    ])
    expect(scheduler.delays).toEqual([250])
  })

  it('resolves on the acknowledgement, applies its patch, and cancels the timer', async () => {
    const result = barrier.request(interviewId, send)
    expect(
      barrier.acknowledge(interviewId, {
        turnId: 'flush-1',
        patch: { cursorLine: 7 },
        whiteboardPngBase64: 'iVBOR',
      }),
    ).toBe(true)
    expect(await result).toEqual({ acked: true, whiteboardPngBase64: 'iVBOR' })
    expect(cache.get(interviewId).cursorLine).toBe(7)
    expect(scheduler.pending).toBe(0)
  })

  it('falls back to the last synced state when the deadline passes first', async () => {
    cache.applyPatch(interviewId, { cursorLine: 2 })
    const result = barrier.request(interviewId, send)
    scheduler.fireNext()
    expect(await result).toEqual({ acked: false })
    expect(cache.get(interviewId).cursorLine).toBe(2)
    expect(barrier.pendingCount()).toBe(0)
  })

  it('ignores a late acknowledgement, and the patch in it', async () => {
    const result = barrier.request(interviewId, send)
    scheduler.fireNext()
    await result
    expect(barrier.acknowledge(interviewId, { turnId: 'flush-1', patch: { cursorLine: 9 } })).toBe(
      false,
    )
    expect(cache.get(interviewId).cursorLine).toBeNull()
  })

  it("does not let one interview acknowledge another interview's flush", async () => {
    const result = barrier.request(interviewId, send)
    expect(
      barrier.acknowledge('other-interview', { turnId: 'flush-1', patch: { cursorLine: 1 } }),
    ).toBe(false)
    expect(barrier.pendingCount()).toBe(1)
    expect(cache.get(interviewId).cursorLine).toBeNull()
    barrier.acknowledge(interviewId, { turnId: 'flush-1' })
    expect(await result).toEqual({ acked: true })
  })

  it('accepts only the first acknowledgement for a flush', () => {
    void barrier.request(interviewId, send)
    expect(barrier.acknowledge(interviewId, { turnId: 'flush-1' })).toBe(true)
    expect(barrier.acknowledge(interviewId, { turnId: 'flush-1' })).toBe(false)
  })

  it('reports a patch that breaks a limit, and still completes the flush', async () => {
    const result = barrier.request(interviewId, send)
    barrier.acknowledge(interviewId, { turnId: 'flush-1', patch: { activeFilePath: 'nope.py' } })
    expect(await result).toEqual({
      acked: true,
      patchError: 'activeFilePath "nope.py" is not in the workspace',
    })
  })

  it('cancels the pending flushes of one interview only', async () => {
    const mine = barrier.request(interviewId, send)
    const theirs = barrier.request('other', send)
    barrier.cancel(interviewId)
    expect(await mine).toEqual({ acked: false })
    expect(barrier.pendingCount()).toBe(1)
    barrier.acknowledge('other', { turnId: 'flush-2' })
    expect(await theirs).toEqual({ acked: true })
  })
})
