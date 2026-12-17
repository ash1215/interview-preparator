// Active-time accounting for one interview (PLAN P4.6). The clock runs only while the interview is
// active and at least one browser tab is connected, so closing the laptop does not use up the
// candidate's time. State is two numbers that map onto `interviews.elapsed_active_ms` and
// `interviews.last_resumed_at`.

export interface ClockState {
  elapsedActiveMs: number
  /** Wall-clock ms when the current running stretch started; `null` while stopped. */
  lastResumedAt: number | null
}

export class InterviewClock {
  private base: number
  private resumedAt: number | null

  /**
   * `lastResumedAt` from a previous process means the server stopped without settling the clock.
   * Time since then is unknown, so it is not counted: the clock starts stopped.
   */
  constructor(
    stored: ClockState,
    private readonly now: () => number,
  ) {
    this.base = stored.elapsedActiveMs
    this.resumedAt = null
  }

  get running(): boolean {
    return this.resumedAt !== null
  }

  elapsed(): number {
    return this.base + (this.resumedAt === null ? 0 : Math.max(0, this.now() - this.resumedAt))
  }

  /** Returns `true` when this changed the state. */
  start(): boolean {
    if (this.resumedAt !== null) return false
    this.resumedAt = this.now()
    return true
  }

  /** Returns `true` when this changed the state. */
  stop(): boolean {
    if (this.resumedAt === null) return false
    this.base = this.elapsed()
    this.resumedAt = null
    return true
  }

  /** The values to store. Rebases a running clock so a crash loses only the time since now. */
  checkpoint(): ClockState {
    if (this.resumedAt !== null) {
      this.base = this.elapsed()
      this.resumedAt = this.now()
    }
    return { elapsedActiveMs: this.base, lastResumedAt: this.resumedAt }
  }
}
