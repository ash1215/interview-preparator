// Phase lookup and time nudges: pure functions of elapsed time (PLAN P4.6).
import type { PhaseDefinition } from './types'

/** The twist is injected once the round is at least this far through its duration. */
export const TWIST_START_FRACTION = 0.62

export function elapsedFraction(elapsedMs: number, durationMs: number): number {
  if (durationMs <= 0) return 1
  return Math.min(1, Math.max(0, elapsedMs / durationMs))
}

/** The phase whose range holds `fraction`. The last phase also covers overtime. */
export function resolvePhase(
  phases: readonly PhaseDefinition[],
  fraction: number,
): PhaseDefinition {
  const first = phases[0]
  if (!first) throw new Error('a round needs at least one phase')
  for (const phase of phases) {
    if (fraction >= phase.startFraction && fraction < phase.endFraction) return phase
  }
  return phases[phases.length - 1] ?? first
}

/** Throws when phases are not contiguous over [0, 1]. Used by tests and at registry load. */
export function assertValidPhases(phases: readonly PhaseDefinition[]): void {
  const first = phases[0]
  const last = phases[phases.length - 1]
  if (!first || !last) throw new Error('a round needs at least one phase')
  if (first.startFraction !== 0) throw new Error('the first phase must start at 0')
  if (last.endFraction !== 1) throw new Error('the last phase must end at 1')
  const ids = new Set<string>()
  phases.forEach((phase, i) => {
    if (ids.has(phase.id)) throw new Error(`duplicate phase id "${phase.id}"`)
    ids.add(phase.id)
    if (phase.endFraction <= phase.startFraction) throw new Error(`phase "${phase.id}" is empty`)
    const next = phases[i + 1]
    if (next && next.startFraction !== phase.endFraction) {
      throw new Error(`phase "${phase.id}" does not meet "${next.id}"`)
    }
  })
}

const MINUTE_MS = 60_000

/** Remaining-time marks, largest first. Each fires once, when the clock crosses it. */
const REMAINING_MARKS: ReadonlyArray<{ atMs: number; text: string }> = [
  { atMs: 10 * MINUTE_MS, text: '10 minutes remaining' },
  { atMs: 5 * MINUTE_MS, text: '5 minutes remaining' },
  { atMs: 1 * MINUTE_MS, text: '1 minute remaining' },
  { atMs: 0, text: 'Time is up' },
]

/**
 * Time warning included in a turn's prompt once the round is nearly out of time, so the
 * interviewer steers toward a wrap-up. Unlike `remainingNudge` it is stateless: it describes
 * where the clock is now, not what it just crossed.
 */
export function turnTimeNudge(remainingMs: number, durationMs: number): string | null {
  if (remainingMs <= 0) return 'Time is up. Bring the interview to a close now.'
  if (remainingMs <= 5 * MINUTE_MS && durationMs > 5 * MINUTE_MS) {
    return `About ${Math.ceil(remainingMs / MINUTE_MS)} minute(s) remain. Move toward a wrap-up.`
  }
  if (remainingMs <= 10 * MINUTE_MS && durationMs > 10 * MINUTE_MS) {
    return 'Under 10 minutes remain. Make sure the most important areas have been covered.'
  }
  return null
}

/**
 * The nudge for the tightest mark crossed between two readings, or `null`. A mark is skipped when
 * the round is short enough that it would be present from the start (a 5-minute round never says
 * "10 minutes remaining").
 */
export function remainingNudge(
  previousRemainingMs: number,
  remainingMs: number,
  durationMs: number,
): string | null {
  let crossed: string | null = null
  for (const mark of REMAINING_MARKS) {
    if (mark.atMs >= durationMs) continue
    if (previousRemainingMs > mark.atMs && remainingMs <= mark.atMs) crossed = mark.text
  }
  return crossed
}
