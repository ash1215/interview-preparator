import type { InterviewScorecard } from '@ip/shared'

export const DSA_DIMENSION_IDS = [
  'problem_clarification',
  'algorithmic_optimality',
  'coding_fluency',
  'dry_run_verification',
  'communication',
] as const

/** A scorecard that passes the schema and the DSA rubric. Override any field. */
export function makeScorecard(overrides: Partial<InterviewScorecard> = {}): InterviewScorecard {
  return {
    hireSignal: 'lean_hire',
    overallScore: 62,
    executiveSummary: 'You reached a working solution after one hint.',
    dimensions: DSA_DIMENSION_IDS.map((id) => ({
      id,
      label: id,
      score: 3,
      rationale: `Rationale for ${id}.`,
      evidence: [],
    })),
    strengths: ['Asked about duplicates before coding.'],
    improvements: [{ title: 'State complexity earlier', detail: 'Say it before you code.' }],
    timeline: [{ turnIndex: 1, label: 'Found the hash map idea', sentiment: 'positive' }],
    referenceSolutionMarkdown: 'Use a hash map: O(n) time, O(n) space.',
    ...overrides,
  }
}
