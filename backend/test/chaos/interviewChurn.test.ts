// PLAN P11.3: fifty interviews are opened, used, abandoned and reaped. Afterwards nothing is left
// behind in this process: no loaded interview, no pending timer, no file descriptors beyond what a
// single interview needed. Real CLI child processes are covered by the provider and process-group
// tests; here the providers are mocks, so the leak under test is the server's own.
import { existsSync, readdirSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { parseRoundConfig, VoiceSessionConfigSchema } from '@ip/shared'
import { IDLE_REAP_MS } from '../../src/orchestrator/orchestrator'
import type { Scheduler } from '../../src/util/scheduler'
import { startTestBackend, type TestBackend } from '../support/testBackend'
import { WsClient, closeAllClients } from '../support/wsClient'

const INTERVIEWS = 50

/** Keeps every timer and fires the reap timers by hand. */
class CountingScheduler implements Scheduler {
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
  get pending(): number {
    return this.timers.size
  }
  fireDelay(ms: number): boolean {
    for (const [handle, timer] of this.timers) {
      if (timer.ms !== ms) continue
      this.timers.delete(handle)
      timer.fn()
      return true
    }
    return false
  }
  hasDelay(ms: number): boolean {
    return [...this.timers.values()].some((t) => t.ms === ms)
  }
}

/** Open file descriptors of this process, or `null` where the platform does not list them. */
function openDescriptors(): number | null {
  const dir = existsSync('/dev/fd')
    ? '/dev/fd'
    : existsSync('/proc/self/fd')
      ? '/proc/self/fd'
      : null
  return dir ? readdirSync(dir).length : null
}

async function until(check: () => boolean, label: string): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if (check()) return
    await new Promise((r) => setTimeout(r, 5))
  }
  throw new Error(`timed out waiting for ${label}`)
}

let t: TestBackend | undefined
afterEach(async () => {
  closeAllClients()
  await t?.close()
  t = undefined
})

describe('interview churn', () => {
  it(`leaves nothing behind after ${INTERVIEWS} interviews are used, abandoned and reaped`, async () => {
    const scheduler = new CountingScheduler()
    t = await startTestBackend({ scheduler })
    const backend = t.backend
    const ids: string[] = []

    async function oneInterview(): Promise<string> {
      const id = t!.repos.interviews.create({
        roundType: 'dsa',
        status: 'active',
        config: parseRoundConfig('dsa', {}),
        aiProviderId: 'claude-cli',
        providerSessionId: crypto.randomUUID(),
        voiceConfig: VoiceSessionConfigSchema.parse({}),
        currentPhase: 'clarify',
      }).id
      const client = new WsClient(t!, id)
      await client.expect('ai.turn_complete') // the interviewer opens
      client.send({ type: 'chat.send', clientTurnId: `churn-${id}`, text: 'my answer' })
      await client.expect('ai.turn_complete')
      client.socket.close()
      await until(() => scheduler.hasDelay(IDLE_REAP_MS), 'the reap timer')
      return id
    }

    // One interview first, so lazily opened descriptors (database, sockets) are counted in the base.
    ids.push(await oneInterview())
    scheduler.fireDelay(IDLE_REAP_MS)
    await until(() => !backend.orchestrator.isLoaded(ids[0]!), 'the first unload')
    const base = openDescriptors()

    for (let i = 1; i < INTERVIEWS; i++) {
      const id = await oneInterview()
      ids.push(id)
      expect(scheduler.fireDelay(IDLE_REAP_MS)).toBe(true)
      await until(() => !backend.orchestrator.isLoaded(id), `unloading interview ${i}`)
    }

    expect(ids.filter((id) => backend.orchestrator.isLoaded(id))).toEqual([])
    // Only repeating timers of a live interview may remain, and none is live now.
    expect(scheduler.hasDelay(IDLE_REAP_MS)).toBe(false)

    if (base !== null) {
      // Sockets close asynchronously; give them a moment, then compare with the base.
      await until(() => (openDescriptors() ?? 0) <= base + 5, 'descriptors to settle')
      expect(openDescriptors() ?? 0).toBeLessThanOrEqual(base + 5)
    }
  }, 120_000)
})
