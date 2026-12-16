import { createEvaluationRepo } from './evaluationRepo'
import { createExecutionRepo } from './executionRepo'
import { createInterviewRepo } from './interviewRepo'
import { createProblemRepo } from './problemRepo'
import { createSettingsRepo } from './settingsRepo'
import { createSnapshotRepo } from './snapshotRepo'
import { createTurnRepo } from './turnRepo'
import type { RepoDeps } from './common'

export * from './common'
export * from './evaluationRepo'
export * from './executionRepo'
export * from './interviewRepo'
export * from './problemRepo'
export * from './settingsRepo'
export * from './snapshotRepo'
export * from './turnRepo'

export function createRepositories(deps: RepoDeps) {
  return {
    interviews: createInterviewRepo(deps),
    turns: createTurnRepo(deps),
    snapshots: createSnapshotRepo(deps),
    executions: createExecutionRepo(deps),
    evaluations: createEvaluationRepo(deps),
    problems: createProblemRepo(deps),
    settings: createSettingsRepo(deps),
  }
}

export type Repositories = ReturnType<typeof createRepositories>
