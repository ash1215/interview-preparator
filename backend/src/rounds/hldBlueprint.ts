// High-level system-design round (PRD §3.3). The candidate draws on a whiteboard and writes four
// note tabs; the interviewer reads both as text, and sees a picture of the board when it changes.
import { HldRoundConfigSchema, emptyWorkspaceState, type HldRoundConfig } from '@ip/shared'
import { hldRubric } from './rubrics'
import type { PhaseDefinition, RoundBlueprint } from './types'

const LEVEL: Record<HldRoundConfig['targetLevel'], string> = {
  l3_junior:
    'Calibrate for a junior engineer: expect a sensible basic design and clear reasoning. Guide them through gaps.',
  l4_mid:
    'Calibrate for a mid-level engineer: expect a working design with the main trade-offs named.',
  l5_senior:
    'Calibrate for a senior engineer: expect them to drive the discussion, quantify, and defend trade-offs.',
  l6_staff:
    'Calibrate for a staff engineer: expect strong scoping, cross-cutting concerns, failure modes, and evolution over time.',
}

const ESTIMATION: Record<HldRoundConfig['boeEstimationDepth'], string> = {
  skip: 'Skip back-of-envelope estimation unless the candidate raises it.',
  light_sanity_check:
    'Ask for a quick back-of-envelope sanity check on scale and storage. Accept rough numbers.',
  rigorous_math:
    'Ask for careful back-of-envelope math on traffic, storage and bandwidth, and check their arithmetic.',
}

const WORKSPACE = [
  'The candidate has a whiteboard and four note tabs: requirements, estimation, api and data-model. They arrive as <whiteboard> and <note> elements.',
  'Ask the candidate to put things on the board rather than drawing or listing them yourself. When something they say is missing from the board or the notes, ask them to add it.',
  'Check the drawing against what they say: components that are not connected, arrows with no label, an unlabeled box, a component named in chat but not drawn. Point at these one at a time.',
  'When the board changes between turns, <changes> says how. React to what is new instead of describing the whole board again.',
].join('\n')

const LEAD: Record<HldRoundConfig['interviewerLedVsCandidateLed'], string> = {
  candidate_led:
    'The candidate leads. Let them set the agenda and move on only when they ask or time requires it.',
  guided:
    'Guide the flow: after each stage, steer to the next topic if the candidate has not moved on.',
}

function phases(config: HldRoundConfig): PhaseDefinition[] {
  const withEstimation = config.boeEstimationDepth !== 'skip'
  const list: PhaseDefinition[] = [
    {
      id: 'requirements',
      label: 'Requirements',
      startFraction: 0,
      endFraction: 0.12,
      interviewerDirective:
        'Present the prompt briefly and let the candidate scope it: functional needs, scale, and non-functional goals. Answer only what is asked.',
    },
  ]
  let at = 0.12
  if (withEstimation) {
    list.push({
      id: 'estimation',
      label: 'Estimation',
      startFraction: at,
      endFraction: 0.22,
      interviewerDirective: 'Have the candidate size the system with back-of-envelope numbers.',
    })
    at = 0.22
  }
  list.push(
    {
      id: 'high_level',
      label: 'High-level design',
      startFraction: at,
      endFraction: 0.5,
      interviewerDirective:
        'Have the candidate draw the main components and the data flow on the whiteboard, and write the API and data model in the notes. Refer to what is on the board by name.',
    },
    {
      id: 'deep_dive',
      label: 'Deep dive',
      startFraction: 0.5,
      endFraction: 0.85,
      interviewerDirective:
        'Dive into the configured areas one at a time. Ask the candidate to show the change on the whiteboard, and press on bottlenecks, failure modes and trade-offs.',
    },
    {
      id: 'wrap_up',
      label: 'Wrap-up',
      startFraction: 0.85,
      endFraction: 1,
      interviewerDirective:
        'Ask the candidate to summarize the design, its weak points and how it would evolve.',
    },
  )
  return list
}

export const hldBlueprint: RoundBlueprint<HldRoundConfig> = {
  roundType: 'hld',
  displayName: 'High-level design',
  configSchema: HldRoundConfigSchema,
  defaultConfig: HldRoundConfigSchema.parse({}),

  durationMinutes: (config) => config.durationMinutes,
  buildInitialWorkspace: () => ({
    ...emptyWorkspaceState(),
    notes: { requirements: '', estimation: '', api: '', 'data-model': '' },
  }),
  getPhases: phases,

  getEvaluationRubric: (config) => hldRubric(config),

  describeConstraints: (config) => [
    ['mode', 'hld'],
    ['level', config.targetLevel],
    ['domain', config.domainCategory],
    ['estimation', config.boeEstimationDepth],
    ['lead', config.interviewerLedVsCandidateLed],
  ],

  buildSystemPrompt({ config, problem }) {
    const lines = [
      'ROUND: high-level system design.',
      LEVEL[config.targetLevel],
      ESTIMATION[config.boeEstimationDepth],
      LEAD[config.interviewerLedVsCandidateLed],
      WORKSPACE,
      `Deep-dive areas: ${config.deepDiveAreas.join(', ')}.`,
    ]
    if (!problem) {
      lines.push(
        `No problem is preselected. Choose a system-design prompt in the "${config.domainCategory}" category (any category if it is "surprise_me") and present it briefly in your first message.`,
      )
    }
    return lines.join('\n')
  },
  // No twist: the HLD config has no `extensibilityTwist` flag yet.
}
