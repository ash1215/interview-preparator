import type { HireSignal } from '@ip/shared'

export const HIRE_SIGNAL_LABELS: Record<HireSignal, string> = {
  strong_no_hire: 'Strong no hire',
  no_hire: 'No hire',
  lean_no_hire: 'Lean no hire',
  lean_hire: 'Lean hire',
  hire: 'Hire',
  strong_hire: 'Strong hire',
}

export const HIRE_SIGNAL_OPTIONS = Object.entries(HIRE_SIGNAL_LABELS) as [HireSignal, string][]

/** Positive signals are green, negative red, the middle amber: a colour class, never the only cue. */
export function signalTone(signal: HireSignal): 'good' | 'mixed' | 'bad' {
  if (signal === 'hire' || signal === 'strong_hire') return 'good'
  if (signal === 'lean_hire' || signal === 'lean_no_hire') return 'mixed'
  return 'bad'
}
