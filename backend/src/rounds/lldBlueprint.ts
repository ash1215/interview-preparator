// Low-level design / machine-coding round (PRD §3.2). Phase 8 adds the rubric, the multi-file
// context budget and the stress-test specifics.
import { LldRoundConfigSchema, type LldRoundConfig } from '@ip/shared'
import { codeWorkspace } from './workspaces'
import { lldRubric } from './rubrics'
import type { PhaseDefinition, RoundBlueprint } from './types'

const EXPECTATION: Record<LldRoundConfig['codeExpectation'], string> = {
  full_runnable:
    'The candidate should produce a complete, runnable solution. They can run the tests (core and extended cases); judge their work against the actual results and expect every method to be implemented.',
  skeleton_and_core:
    'The candidate should write the class skeleton and one core flow in real code. Stubbed methods for the rest are fine; do not ask them to finish every method. Their test runs cover the core cases only, so a failure outside the flow they chose is expected.',
  interfaces_and_pseudocode:
    'The candidate should define interfaces and write pseudocode for the key flows. Code is not executed in this round.',
}

const CONCURRENCY: Record<LldRoundConfig['concurrencyMode'], string> = {
  none: 'Concurrency is out of scope. Do not raise it.',
  conceptual_discussion:
    'Discuss thread-safety conceptually: where shared state lives, what could race, and how they would protect it. No stress test is run.',
  executable_stress_test:
    'The candidate can run a concurrency stress test that calls the class from many threads. When a result shows "Race Detected", read the scenario and the reason in the test results and discuss that actual output with them: what interleaving causes it and how they would fix it. Do not tell them the fix outright.',
}

const UML: Record<LldRoundConfig['umlExpectation'], string> = {
  optional: 'A class diagram is optional. Welcome one, but do not require it.',
  required_before_code: 'Ask for a class diagram before the candidate starts writing code.',
  code_only: 'No diagram is expected. Work from the code.',
}

function phases(): PhaseDefinition[] {
  return [
    {
      id: 'requirements',
      label: 'Requirements',
      startFraction: 0,
      endFraction: 0.12,
      interviewerDirective:
        'Present the problem in a deliberately short, ambiguous form. Make the candidate ask about scope, actors and constraints. Answer only what is asked.',
    },
    {
      id: 'design',
      label: 'Design',
      startFraction: 0.12,
      endFraction: 0.3,
      interviewerDirective:
        'Discuss the entities, relationships, interfaces and patterns they choose. Ask why, and what would change if a requirement moved.',
    },
    {
      id: 'implementation',
      label: 'Implementation',
      startFraction: 0.3,
      endFraction: 0.7,
      interviewerDirective:
        'The candidate is writing code. Comment on specific files and lines. Check naming, responsibilities, and error handling.',
    },
    {
      id: 'extend',
      label: 'Extensibility & concurrency',
      startFraction: 0.7,
      endFraction: 0.9,
      interviewerDirective:
        'Probe how the design absorbs change and how it behaves under concurrent use, as the config allows.',
    },
    {
      id: 'wrap_up',
      label: 'Wrap-up',
      startFraction: 0.9,
      endFraction: 1,
      interviewerDirective:
        'Ask the candidate to summarize the trade-offs and what they would do with more time.',
    },
  ]
}

export const lldBlueprint: RoundBlueprint<LldRoundConfig> = {
  roundType: 'lld',
  displayName: 'Low-level design',
  configSchema: LldRoundConfigSchema,
  defaultConfig: LldRoundConfigSchema.parse({}),

  durationMinutes: (config) => config.durationMinutes,
  buildInitialWorkspace: (problem, config) => codeWorkspace(problem, config.language),
  getPhases: phases,

  getEvaluationRubric: (config) => lldRubric(config),

  describeConstraints: (config) => [
    ['mode', 'lld'],
    ['language', config.language],
    ['code_expectation', config.codeExpectation],
    ['concurrency', config.concurrencyMode],
    ['uml', config.umlExpectation],
  ],

  buildSystemPrompt({ config, problem }) {
    const lines = [
      'ROUND: low-level design (machine coding).',
      `Language: ${config.language}.`,
      EXPECTATION[config.codeExpectation],
      CONCURRENCY[config.concurrencyMode],
      UML[config.umlExpectation],
      `Focus areas: ${config.focusAreas.join(', ')}.`,
    ]
    if (!problem) {
      lines.push(
        'No problem is preselected. Choose a classic low-level design problem and present it briefly and ambiguously in your first message.',
      )
    }
    return lines.join('\n')
  },

  getMidRoundTwistDirective(config) {
    if (!config.extensibilityTwist) return null
    return 'Introduce ONE new requirement now, in a sentence or two, that tests how well the candidate design extends (a new variant, a new rule, or a new consumer). If the private interviewer notes name a twist, use that one; otherwise pick one that fits their current design. Then ask how they would change it, before they edit any code.'
  },
}
