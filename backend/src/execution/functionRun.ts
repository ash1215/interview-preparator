// Runs a solution against a function problem's cases with a given runner: the whole path from
// source code to verdict, without the interview around it. The execution service builds the same
// thing from an interview's workspace; the problem-bank check and the conformance tests use this.
import type { FunctionProblemSpec } from '@ip/shared'
import { testCases } from './cases'
import { SOLUTION_FILE, buildFunctionHarness, newDelimiter, type HarnessLanguage } from './harness'
import { DEFAULT_LIMITS, type CodeRunner } from './types'
import { interpretFunctionRun, type InterpretedRun } from './verdicts'

export interface RunSolutionOptions {
  /** `false` runs the samples only. Default `true`: samples and hidden cases. */
  includeHidden?: boolean
  signal?: AbortSignal
}

export async function runSolution(
  runner: CodeRunner,
  spec: FunctionProblemSpec,
  language: HarnessLanguage,
  code: string,
  options: RunSolutionOptions = {},
): Promise<InterpretedRun> {
  const includeHidden = options.includeHidden ?? true
  const cases = testCases(spec, includeHidden)
  const delimiter = newDelimiter()
  const built = buildFunctionHarness({
    spec,
    language,
    files: { [SOLUTION_FILE[language]]: { language, content: code } },
    cases: cases.map(({ index, name, hidden, args }) => ({ index, name, hidden, args })),
    delimiter,
  })
  const limits = {
    compileTimeoutMs: DEFAULT_LIMITS.compileTimeoutMs,
    runTimeoutMs: DEFAULT_LIMITS.runTimeoutMs,
    memoryLimitBytes:
      language === 'java' ? DEFAULT_LIMITS.javaMemoryLimitBytes : DEFAULT_LIMITS.memoryLimitBytes,
  }
  const raw = await runner.run({ language, files: built.files, ...limits }, options.signal)
  return interpretFunctionRun({
    raw,
    runnerId: runner.id,
    language,
    runKind: includeHidden ? 'hidden_tests' : 'sample_tests',
    delimiter,
    cases,
    runTimeoutMs: limits.runTimeoutMs,
  })
}
