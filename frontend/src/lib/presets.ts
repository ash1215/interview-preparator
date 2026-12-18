// Ready-made round setups for the configurator (PLAN P12.3). A preset is only a starting point: it
// fills the same fields the candidate can edit, and every value must pass the shared round schema
// (a test checks that, so a schema change cannot leave a preset broken).
import type { RoundType } from '@ip/shared'

export interface RoundPreset {
  id: string
  label: string
  description: string
  roundType: RoundType
  /** Values for the round's config fields. Anything left out takes the blueprint default. */
  config: Record<string, unknown>
}

export const ROUND_PRESETS: readonly RoundPreset[] = [
  {
    id: 'faang-dsa-45',
    label: 'FAANG-style 45-min DSA',
    description:
      'Hard problem, a bar-raiser interviewer, no hints unless you ask for none. 45 minutes.',
    roundType: 'dsa',
    config: {
      difficulty: 'hard',
      durationMinutes: 45,
      interviewerStyle: 'stress_bar_raiser',
      hintPolicy: 'strict_none',
      questionStructure: 'single_with_followups',
    },
  },
  {
    id: 'staff-hld-60',
    label: 'Staff-level HLD, 60 min',
    description:
      'Staff bar: deep dives on partitioning, consistency and fault tolerance, with real estimates. 60 minutes.',
    roundType: 'hld',
    config: {
      targetLevel: 'l6_staff',
      durationMinutes: 60,
      boeEstimationDepth: 'rigorous_math',
      deepDiveAreas: ['partitioning', 'consistency_consensus', 'fault_tolerance_dr', 'caching'],
      interviewerLedVsCandidateLed: 'candidate_led',
    },
  },
]

/** The presets whose round type the server offers, in their listed order. */
export function presetsFor(roundTypes: readonly RoundType[]): RoundPreset[] {
  return ROUND_PRESETS.filter((p) => roundTypes.includes(p.roundType))
}
