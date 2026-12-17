import type { Scheduler } from '../../src/util/scheduler'

/** A `Scheduler` whose timers fire only when the test says so. No clock, no sleeping. */
export class ManualScheduler implements Scheduler {
  private nextHandle = 1
  private readonly timers = new Map<number, { fn: () => void; ms: number }>()

  set(fn: () => void, ms: number): number {
    const handle = this.nextHandle++
    this.timers.set(handle, { fn, ms })
    return handle
  }

  clear(handle: unknown): void {
    this.timers.delete(handle as number)
  }

  /** Delays of the timers that are waiting, oldest first. */
  get delays(): number[] {
    return [...this.timers.values()].map((t) => t.ms)
  }

  get pending(): number {
    return this.timers.size
  }

  /** Fires the oldest waiting timer. Returns `false` when none is waiting. */
  fireNext(): boolean {
    const first = this.timers.entries().next()
    if (first.done) return false
    const [handle, timer] = first.value
    this.timers.delete(handle)
    timer.fn()
    return true
  }
}

/** A clock the test moves by hand. */
export class FakeClock {
  constructor(private time = 1_000_000) {}
  now = (): number => this.time
  advance(ms: number): void {
    this.time += ms
  }
}
