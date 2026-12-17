// What each round is scored on (PRD §9, PLAN P6.9/P7.1). The evaluator asks the model for exactly
// these dimension ids, so a scorecard always has the same rows and rounds can be compared.
import type { DsaRoundConfig, HldRoundConfig, LldRoundConfig } from '@ip/shared'
import type { EvaluationRubric } from './types'

const COMMON_SCALE =
  'Score each dimension from 1 (poor) to 5 (excellent) against the expectations of the target level. Ground every score in evidence from the transcript or the workspace.'

export function dsaRubric(config: DsaRoundConfig): EvaluationRubric {
  return {
    scale: COMMON_SCALE,
    dimensions: [
      {
        id: 'problem_clarification',
        label: 'Problem clarification',
        guidance:
          'Did they restate the problem, ask about constraints, input ranges, edge cases and expected output before coding? Did they avoid assumptions they could have checked?',
      },
      {
        id: 'algorithmic_optimality',
        label: 'Algorithmic optimality',
        guidance:
          'Did they reach a correct approach, compare alternatives, and state time and space complexity correctly? Compare the result with the optimal solution in the interviewer notes.',
      },
      {
        id: 'coding_fluency',
        label: 'Coding fluency and correctness',
        guidance: `Is the ${config.language} code correct, idiomatic and readable? Use the test runs: how many failures, how many runs it took, and whether bugs were found by the candidate or pointed out.`,
      },
      {
        id: 'dry_run_verification',
        label: 'Dry run and verification',
        guidance:
          'Did they trace their code on an example, choose edge-case tests, and read run output critically instead of resubmitting blindly?',
      },
      {
        id: 'communication',
        label: 'Communication',
        guidance:
          'Did they think aloud, structure their explanation, respond well to hints and follow-ups, and stay collaborative? Note how many hints they needed.',
      },
    ],
    referenceSolution:
      'An annotated solution in the round language (use the interviewer notes when they include one): the approach, the code, and its time and space complexity. Then say concretely what to change in the candidate’s own code to reach it.',
  }
}

export function lldRubric(config: LldRoundConfig): EvaluationRubric {
  const dimensions: EvaluationRubric['dimensions'] = [
    {
      id: 'requirement_gathering',
      label: 'Requirement gathering',
      guidance:
        'Did they clarify scope, actors, use cases and non-goals before designing, and confirm their understanding?',
    },
    {
      id: 'domain_modeling',
      label: 'Domain modeling and SOLID',
      guidance:
        'Are the entities, responsibilities and relationships sensible? Look for single-responsibility classes, small interfaces and sound dependencies.',
    },
    {
      id: 'extensibility',
      label: 'Extensibility and patterns',
      guidance:
        'Can the design absorb the follow-up or twist without rewrites? Are design patterns used where they pay off, and not for show?',
    },
  ]
  if (config.concurrencyMode !== 'none') {
    dimensions.push({
      id: 'concurrency',
      label: 'Concurrency and thread safety',
      guidance:
        'Did they find the shared state, the races and the right protection (locks, atomics, immutability)? Use stress-test results when the round had them.',
    })
  }
  dimensions.push(
    {
      id: 'modularity_testability',
      label: 'Code modularity and testability',
      guidance:
        'Is the code split into cohesive files and classes, with seams for testing (interfaces, injection)? Is it readable and runnable where that was expected?',
    },
    {
      id: 'communication',
      label: 'Communication',
      guidance:
        'Did they explain trade-offs, respond to feedback and keep the discussion structured?',
    },
  )
  return {
    scale: COMMON_SCALE,
    dimensions,
    referenceSolution:
      'A compact reference design: the classes and interfaces with their responsibilities, the key flow in code or pseudocode, and where the twist plugs in. Then say concretely what to change in the candidate’s own design.',
  }
}

export function hldRubric(_config: HldRoundConfig): EvaluationRubric {
  return {
    scale: COMMON_SCALE,
    dimensions: [
      {
        id: 'scope_estimation',
        label: 'Scope and back-of-the-envelope math',
        guidance:
          'Did they pin down functional and non-functional requirements and estimate traffic, storage and bandwidth with sensible numbers?',
      },
      {
        id: 'api_data_model',
        label: 'API and data modeling',
        guidance:
          'Are the APIs and the data model suited to the access patterns, with sensible keys, indexes and storage choices?',
      },
      {
        id: 'architecture',
        label: 'Architecture completeness',
        guidance:
          'Does the design cover the main components and the request and data flow end to end? Is anything essential missing?',
      },
      {
        id: 'scalability_bottlenecks',
        label: 'Scalability and bottlenecks',
        guidance:
          'Did they find bottlenecks and single points of failure, and handle scale, caching, partitioning, replication and failure modes?',
      },
      {
        id: 'tradeoffs',
        label: 'Trade-off articulation',
        guidance: 'Did they name alternatives, choose with reasons, and say what the choice costs?',
      },
    ],
    referenceSolution:
      'A reference architecture: requirements, estimates, APIs, data model, components with the main flow, and the key trade-offs. Then say concretely what to add or change in the candidate’s own design.',
  }
}
