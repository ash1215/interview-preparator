// DSA / coding round (PRD §3.1). Phase 6 (P6.9) adds the rubric and richer context extraction.
import { DsaRoundConfigSchema, type DsaRoundConfig } from '@ip/shared'
import { codeWorkspace } from './workspaces'
import { dsaRubric } from './rubrics'
import type { PhaseDefinition, RoundBlueprint } from './types'

const STYLE: Record<DsaRoundConfig['interviewerStyle'], string> = {
  coaching:
    'Be warm and encouraging. Offer gentle nudges, name what the candidate did well, and help them recover from mistakes.',
  faang_neutral:
    'Be neutral and professional, like an interviewer at a large tech company. Do not say whether an answer is right or wrong until the candidate has justified it.',
  stress_bar_raiser:
    'Act as a demanding bar-raiser. Probe every claim, ask for a justification of complexity, and push on edge cases. Stay respectful and never hostile.',
}

const HINTS: Record<DsaRoundConfig['hintPolicy'], string> = {
  proactive_on_stall:
    'If the candidate has been stuck for a while, offer a small nudge in the form of a question. Never hand over the approach.',
  on_request_only:
    'Give a hint only when the candidate asks for one, and make it the smallest hint that unblocks them.',
  strict_none:
    'Do not give hints. If asked, say hints are not part of this round and ask a clarifying question instead.',
}

const EXECUTION: Record<DsaRoundConfig['executionMode'], string> = {
  runnable_with_tests:
    "The candidate can use Run (their own input), Run Tests (the sample tests) and Submit (the sample and hidden tests). A run appears in <execution_result> only on the turn after it happened. When one is shown, base what you say on it: quote the actual output, the failing test name with its expected and actual values, and the candidate's own line numbers for any error. Hidden tests show pass or fail only. Never reveal, guess or hint at a hidden test's input or expected output; say a hidden case failed and ask what kinds of input they have not considered. If no run has been shown, do not claim the code passes or fails, and ask them to run it.",
  runnable_custom_only:
    'The candidate can run their code on input they choose. There is no test suite, so ask them to design their own test cases. Base what you say on the actual output in <execution_result> and their line numbers, and do not claim the code is correct because one run printed the right thing.',
  dry_run_no_exec:
    'Code cannot be executed in this round. Ask the candidate to trace their solution by hand on a concrete example.',
}

const QUESTIONS: Record<DsaRoundConfig['questionStructure'], string> = {
  single_with_followups:
    'Use one problem, then follow-up variations such as an optimization or a changed constraint.',
  two_questions:
    'Use two shorter problems. Present the second only when the first is solved or time requires it.',
}

function phases(): PhaseDefinition[] {
  return [
    {
      id: 'clarify',
      label: 'Clarify',
      startFraction: 0,
      endFraction: 0.1,
      interviewerDirective:
        'Present the problem and let the candidate ask clarifying questions. Answer what is asked and do not volunteer constraints they have not asked about.',
    },
    {
      id: 'approach',
      label: 'Approach',
      startFraction: 0.1,
      endFraction: 0.3,
      interviewerDirective:
        'Have the candidate describe an approach and its complexity before they write code. Challenge a weak approach with a question, not a correction.',
    },
    {
      id: 'code',
      label: 'Code',
      startFraction: 0.3,
      endFraction: 0.7,
      interviewerDirective:
        'The candidate is implementing. Stay mostly quiet, answer questions, and comment on specific lines only when it helps.',
    },
    {
      id: 'dry_run',
      label: 'Test & dry run',
      startFraction: 0.7,
      endFraction: 0.85,
      interviewerDirective:
        'Ask the candidate to test the solution, trace an example, and consider edge cases. Use the real execution output when there is one.',
    },
    {
      id: 'followup',
      label: 'Follow-up',
      startFraction: 0.85,
      endFraction: 1,
      interviewerDirective:
        'Discuss complexity trade-offs and one follow-up variation. Wrap up when time is nearly out.',
    },
  ]
}

export const dsaBlueprint: RoundBlueprint<DsaRoundConfig> = {
  roundType: 'dsa',
  displayName: 'DSA / coding',
  configSchema: DsaRoundConfigSchema,
  defaultConfig: DsaRoundConfigSchema.parse({}),

  durationMinutes: (config) => config.durationMinutes,
  buildInitialWorkspace: (problem, config) => codeWorkspace(problem, config.language),
  getPhases: phases,

  getMidRoundTwistDirective(config) {
    if (config.questionStructure !== 'single_with_followups') return null
    return 'If the candidate has a working solution (passing tests or a convincing walkthrough), introduce ONE follow-up to the problem now, in a sentence or two. If they do not, skip the follow-up and keep helping them finish: a tighter complexity bound, a changed constraint (streaming input, larger scale, duplicates, negative values), or a variation. Use a follow-up from the interviewer guide when one fits their solution. Do not reveal how to solve it.'
  },

  getEvaluationRubric: (config) => dsaRubric(config),

  describeConstraints: (config) => [
    ['mode', 'dsa'],
    ['language', config.language],
    ['execution_mode', config.executionMode],
    ['difficulty', config.difficulty],
    ['hint_policy', config.hintPolicy],
  ],

  buildSystemPrompt({ config, problem }) {
    const lines = [
      'ROUND: data structures and algorithms (coding).',
      `Language: ${config.language}.`,
      STYLE[config.interviewerStyle],
      HINTS[config.hintPolicy],
      EXECUTION[config.executionMode],
      QUESTIONS[config.questionStructure],
    ]
    if (!problem) {
      const difficulty =
        config.difficulty === 'adaptive'
          ? 'Start at medium difficulty and adjust it to how the candidate performs.'
          : `Use ${config.difficulty} difficulty.`
      lines.push(
        `No problem is preselected. Choose one yourself and present it in your first message. ${difficulty} Topics: ${config.topics.join(', ')}.`,
      )
    }
    return lines.join('\n')
  },
}
