// What the scripted AI says in the Playwright suite. Each reply is deterministic and visible in the
// UI, so a test can check that the server received what the browser sent:
//   - "Reply #n" counts this provider's turns from 0 (the opening turn is #0);
//   - a turn whose prompt contains E2E_CODE_MARKER says the marker was seen (the editor reached the
//     server with the turn);
//   - a turn that carries a whiteboard picture says "Picture: yes", otherwise "Picture: no".
import type { MockTurnScript } from '../../backend/src/ai/mockProvider'
import type { StreamTurnParams } from '../../backend/src/ai/types'
import type { InterviewScorecard } from '@ip/shared'

export const E2E_CODE_MARKER = 'E2E_CODE_MARKER'

export function e2eMockReply(params: StreamTurnParams, index: number): MockTurnScript {
  const parts = [`Reply #${index}.`]
  if (params.userPrompt.includes(E2E_CODE_MARKER)) parts.push('Code marker seen.')
  if (params.attachments && params.attachments.length > 0) {
    parts.push('Picture: yes.')
  } else {
    parts.push('Picture: no.')
  }
  return { chunks: [parts.join(' ')] }
}

/** The scorecard the report page shows. It passes the shared schema, so the evaluator accepts it. */
export const E2E_SCORECARD: InterviewScorecard = {
  hireSignal: 'lean_hire',
  overallScore: 72,
  executiveSummary: 'Solid approach and clear communication. Tighten the edge-case checks.',
  dimensions: [
    {
      id: 'problem_clarification',
      label: 'Problem clarification',
      score: 4,
      rationale: 'Asked about the input range before coding.',
      evidence: [],
    },
    {
      id: 'algorithmic_optimality',
      label: 'Algorithmic optimality',
      score: 4,
      rationale: 'Reached a linear-time approach.',
      evidence: [],
    },
    {
      id: 'coding_fluency',
      label: 'Coding fluency',
      score: 3,
      rationale: 'Clean code, one slip with the loop bound.',
      evidence: [],
    },
    {
      id: 'dry_run_verification',
      label: 'Dry run and verification',
      score: 3,
      rationale: 'Ran the samples; did not trace an edge case.',
      evidence: [],
    },
    {
      id: 'communication',
      label: 'Communication',
      score: 4,
      rationale: 'Explained the plan before typing.',
      evidence: [],
    },
  ],
  strengths: ['Asked a clarifying question before coding.'],
  improvements: [
    {
      title: 'Check the empty input',
      detail: 'Say what happens when the list is empty before you write the loop.',
    },
  ],
  timeline: [{ turnIndex: 0, label: 'Opened the problem', sentiment: 'neutral' }],
  referenceSolutionMarkdown: 'Use a **hash map**: O(n) time.',
}
