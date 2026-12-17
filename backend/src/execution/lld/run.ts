// Runs a solution against an LLD problem's tests or stress scenarios with a given runner: the whole
// path from source files to verdict, without the interview around it. The execution service builds
// the same thing from an interview's workspace; the problem-bank check and the conformance tests
// use this.
import type { LldProblemSpec, LldTestLanguage, LldTier, VirtualFile } from '@ip/shared'
import { newDelimiter } from '../harness'
import { DEFAULT_LIMITS, type CodeRunner, type ExecutionRequest } from '../types'
import type { InterpretedRun } from '../verdicts'
import { buildLldHarness } from './harness'
import { interpretLldStress, interpretLldTests } from './interpret'
import type { LldMode } from './common'

/** A stress run does the same calls many times over, so it gets more time than a test run. */
export const LLD_RUN_TIMEOUT_MS = { tests: 6_000, stress: 12_000 } as const

export function lldLimits(
  language: string,
  mode: LldMode,
): Pick<ExecutionRequest, 'compileTimeoutMs' | 'runTimeoutMs' | 'memoryLimitBytes'> {
  return {
    compileTimeoutMs: DEFAULT_LIMITS.compileTimeoutMs,
    runTimeoutMs: LLD_RUN_TIMEOUT_MS[mode],
    memoryLimitBytes:
      language === 'java' ? DEFAULT_LIMITS.javaMemoryLimitBytes : DEFAULT_LIMITS.memoryLimitBytes,
  }
}

export interface RunLldOptions {
  mode: LldMode
  /** Tests only: which tiers to run. Default: every test. */
  tiers?: readonly LldTier[]
  signal?: AbortSignal
}

export async function runLldSolution(
  runner: CodeRunner,
  spec: LldProblemSpec,
  language: LldTestLanguage,
  files: Readonly<Record<string, VirtualFile>>,
  options: RunLldOptions,
): Promise<InterpretedRun> {
  const delimiter = newDelimiter()
  const built = buildLldHarness({
    spec,
    language,
    mode: options.mode,
    files,
    tiers: options.tiers ?? ['core', 'extended'],
    delimiter,
  })
  const limits = lldLimits(language, options.mode)
  const raw = await runner.run({ language, files: built.files, ...limits }, options.signal)
  const common = {
    raw,
    runnerId: runner.id,
    language,
    delimiter,
    runTimeoutMs: limits.runTimeoutMs,
  }
  return options.mode === 'stress'
    ? interpretLldStress({ ...common, runKind: 'concurrency_stress', scenarios: built.scenarios })
    : interpretLldTests({ ...common, runKind: 'sample_tests', tests: built.tests })
}
