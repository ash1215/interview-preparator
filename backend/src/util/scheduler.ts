// Timer seam. Code that waits (idle reaping, the flush deadline, phase ticks) takes a `Scheduler`
// so tests fire timers by hand instead of sleeping.
export interface Scheduler {
  set(fn: () => void, ms: number): unknown
  clear(handle: unknown): void
}

export const realScheduler: Scheduler = {
  set(fn, ms) {
    const handle = setTimeout(fn, ms)
    // A pending timer must never keep the server process alive on its own.
    handle.unref()
    return handle
  },
  clear(handle) {
    clearTimeout(handle as NodeJS.Timeout)
  },
}
