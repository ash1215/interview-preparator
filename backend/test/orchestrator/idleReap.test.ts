// PLAN P11.3: an interview nobody has open for 30 minutes is unloaded from memory, and the next
// connection rebuilds it from the database. Timers are fired by hand, never by sleeping.
import { afterEach, describe, expect, it } from 'vitest'
import { parseRoundConfig } from '@ip/shared'
import { IDLE_REAP_MS } from '../../src/orchestrator/orchestrator'
import type { Scheduler } from '../../src/util/scheduler'
import { interviewInput } from '../db/helpers'
import { startTestBackend, type TestBackend } from '../support/testBackend'
import { WsClient, closeAllClients } from '../support/wsClient'

/** Keeps every timer and fires one by its delay, so the test picks the reap timer exactly. */
class DelayScheduler implements Scheduler {
  private next = 1
  private readonly timers = new Map<number, { fn: () => void; ms: number }>()

  set(fn: () => void, ms: number): number {
    const handle = this.next++
    this.timers.set(handle, { fn, ms })
    return handle
  }

  clear(handle: unknown): void {
    this.timers.delete(handle as number)
  }

  hasDelay(ms: number): boolean {
    return [...this.timers.values()].some((t) => t.ms === ms)
  }

  /** Fires the first waiting timer with this delay. Returns `false` when there is none. */
  fireDelay(ms: number): boolean {
    for (const [handle, timer] of this.timers) {
      if (timer.ms !== ms) continue
      this.timers.delete(handle)
      timer.fn()
      return true
    }
    return false
  }
}

let t: TestBackend | undefined

afterEach(async () => {
  closeAllClients()
  await t?.close()
  t = undefined
})

async function until(check: () => boolean, label: string): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (check()) return
    await new Promise((r) => setTimeout(r, 5))
  }
  throw new Error(`timed out waiting for ${label}`)
}

async function setup(): Promise<{ id: string; scheduler: DelayScheduler }> {
  const scheduler = new DelayScheduler()
  t = await startTestBackend({ scheduler })
  const id = t.repos.interviews.create(
    interviewInput({
      roundType: 'dsa',
      config: parseRoundConfig('dsa', {}),
      providerSessionId: '',
      aiProviderId: 'claude-cli',
    }),
  ).id
  t.repos.turns.append({
    interviewId: id,
    role: 'interviewer',
    inputMode: 'text',
    contentText: 'Hi',
  })
  return { id, scheduler }
}

describe('idle interview reaping', () => {
  it('unloads an interview after 30 minutes with no open tab, and reloads it on reconnect', async () => {
    const { id, scheduler } = await setup()
    const backend = t!.backend
    const first = new WsClient(t!, id)
    await first.expect('session.state')
    expect(backend.orchestrator.isLoaded(id)).toBe(true)

    first.socket.close()
    await until(() => scheduler.hasDelay(IDLE_REAP_MS), 'the reap timer')
    expect(scheduler.fireDelay(IDLE_REAP_MS)).toBe(true)
    await until(() => !backend.orchestrator.isLoaded(id), 'the unload')

    const again = new WsClient(t!, id)
    await again.expect('session.state')
    expect(backend.orchestrator.isLoaded(id)).toBe(true)
  })

  it('does not unload when a tab reconnects before the timer fires', async () => {
    const { id, scheduler } = await setup()
    const backend = t!.backend
    const first = new WsClient(t!, id)
    await first.expect('session.state')

    first.socket.close()
    await until(() => scheduler.hasDelay(IDLE_REAP_MS), 'the reap timer')
    const second = new WsClient(t!, id)
    await second.expect('session.state')

    // The timer was cancelled on reconnect, so nothing is left to fire.
    expect(scheduler.fireDelay(IDLE_REAP_MS)).toBe(false)
    expect(backend.orchestrator.isLoaded(id)).toBe(true)
  })
})
