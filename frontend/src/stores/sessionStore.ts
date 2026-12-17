// Interview-level state: the interview record, the connection, the phase and the clock.
import { create } from 'zustand'
import type { InterviewDto, InterviewStatus } from '@ip/shared'
import type { SocketStatus } from '../services/interviewSocket'

export interface Clock {
  /** Active time used when `at` was taken. */
  elapsedMs: number
  /** `Date.now()` when `elapsedMs` was taken. */
  at: number
}

interface SessionState {
  interview: InterviewDto | null
  connection: SocketStatus
  status: InterviewStatus | null
  phase: string | null
  clock: Clock
  /** Latest time nudge from a `phase.tick`, e.g. "5 minutes remaining". */
  nudge: string | null

  reset(): void
  setInterview(interview: InterviewDto, now: number): void
  setConnection(connection: SocketStatus, now: number): void
  setStatus(status: InterviewStatus, now: number): void
  applyTick(tick: { phase: string; elapsedMs: number; nudge?: string }, now: number): void
}

/** The clock runs while the interview is active and the socket is open (the server's rule). */
export function isClockRunning(state: Pick<SessionState, 'status' | 'connection'>): boolean {
  return state.status === 'active' && state.connection === 'open'
}

export function elapsedAt(
  state: Pick<SessionState, 'clock' | 'status' | 'connection'>,
  now: number,
): number {
  return state.clock.elapsedMs + (isClockRunning(state) ? Math.max(0, now - state.clock.at) : 0)
}

const INITIAL = {
  interview: null,
  connection: 'idle',
  status: null,
  phase: null,
  clock: { elapsedMs: 0, at: 0 },
  nudge: null,
} as const

export const useSessionStore = create<SessionState>()((set) => ({
  ...INITIAL,

  reset: () => set({ ...INITIAL }),

  setInterview: (interview, now) =>
    set({
      interview,
      status: interview.status,
      phase: interview.currentPhase,
      clock: { elapsedMs: interview.elapsedActiveMs, at: now },
    }),

  // Freeze or resume the clock without losing the time already counted.
  setConnection: (connection, now) =>
    set((s) => ({
      connection,
      clock: { elapsedMs: elapsedAt(s, now), at: now },
    })),

  setStatus: (status, now) =>
    set((s) => ({
      status,
      clock: { elapsedMs: elapsedAt(s, now), at: now },
    })),

  applyTick: (tick, now) =>
    set((s) => ({
      phase: tick.phase,
      clock: { elapsedMs: tick.elapsedMs, at: now },
      nudge: tick.nudge ?? s.nudge,
    })),
}))
