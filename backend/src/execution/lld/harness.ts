// Turns an LLD problem, the candidate's files and a run kind into the files to run (PLAN P8.2).
//
// A run is the candidate's files plus a reflection runner in the same language and one data file
// with the calls to make. Tests send calls only: the values they must return stay here, and the
// verdict logic compares them with what the runner prints. A stress scenario carries its own rule,
// since the rule is checked while the threads run.
import {
  lldFacadeFile,
  type LldProblemSpec,
  type LldStress,
  type LldTestLanguage,
  type LldTier,
  type VirtualFile,
} from '@ip/shared'
import { HarnessError } from '../harness'
import type { ExecutionFile } from '../types'
import {
  LLD_STRESS_FILE,
  LLD_TESTS_FILE,
  type LldExpectedScenario,
  type LldExpectedTest,
  type LldMode,
} from './common'
import { JAVA_LLD_RUNNER_FILE, javaLldRunner } from './java'
import { PYTHON_LLD_RUNNER_FILE, pythonLldRunner } from './python'
import { TS_LLD_RUNNER_FILE, typescriptLldRunner } from './typescript'

export * from './common'
export { lldStarterFilesFor, lldStarterFor } from './starters'

const RUNNER_FILE: Readonly<Record<LldTestLanguage, string>> = {
  java: JAVA_LLD_RUNNER_FILE,
  python: PYTHON_LLD_RUNNER_FILE,
  typescript: TS_LLD_RUNNER_FILE,
}

export interface BuildLldHarnessInput {
  spec: LldProblemSpec
  language: LldTestLanguage
  mode: LldMode
  /** The candidate's workspace files. */
  files: Readonly<Record<string, VirtualFile>>
  /** Which tests to run; ignored for stress. */
  tiers: readonly LldTier[]
  delimiter: string
}

export interface BuiltLldHarness {
  /** First file is the entry point. */
  files: ExecutionFile[]
  tests: LldExpectedTest[]
  scenarios: LldExpectedScenario[]
}

const canon = (value: unknown): string => JSON.stringify(value)

function stressLine(index: number, scenario: LldStress): string {
  return JSON.stringify({
    i: index,
    construct: scenario.construct,
    setup: scenario.setup.map((s) => ({ call: s.call, args: s.args })),
    threads: scenario.threads,
    rounds: scenario.rounds,
    iterations: scenario.iterations,
    ops: scenario.ops,
    resultCount: scenario.resultCount
      ? { value: canon(scenario.resultCount.value), times: scenario.resultCount.times }
      : null,
    final: scenario.final.map((c) => ({ call: c.call, args: c.args, expect: canon(c.expect) })),
  })
}

export function buildLldHarness(input: BuildLldHarnessInput): BuiltLldHarness {
  const { spec, language, mode, files, delimiter } = input
  const facade = lldFacadeFile(spec, language)
  if (!files[facade]) {
    throw new HarnessError(
      `This problem is tested through the class ${spec.className} in ${facade}, but that file is not in your workspace. Create it, or restore the starter.`,
    )
  }
  const runnerFile = RUNNER_FILE[language]
  for (const reserved of [runnerFile, LLD_TESTS_FILE, LLD_STRESS_FILE]) {
    if (files[reserved]) {
      throw new HarnessError(`${reserved} is used by the test runner. Rename that file.`)
    }
  }

  let tests: LldExpectedTest[] = []
  let scenarios: LldExpectedScenario[] = []
  let dataFile: ExecutionFile
  if (mode === 'tests') {
    const chosen = spec.tests.filter((t) => input.tiers.includes(t.tier))
    tests = chosen.map((t, index) => ({
      index,
      name: t.name,
      construct: t.construct,
      steps: t.steps.map((s) => ({
        call: s.call,
        args: s.args,
        expect: s.expect === undefined || s.throws === true ? null : canon(s.expect),
        throws: s.throws === true,
      })),
    }))
    dataFile = {
      name: LLD_TESTS_FILE,
      content: chosen
        .map((t, i) =>
          JSON.stringify({
            i,
            construct: t.construct,
            steps: t.steps.map((s) => ({ call: s.call, args: s.args })),
          }),
        )
        .join('\n'),
    }
  } else {
    scenarios = spec.stress.map((s, index) => ({ index, name: s.name }))
    dataFile = {
      name: LLD_STRESS_FILE,
      content: spec.stress.map((s, i) => stressLine(i, s)).join('\n'),
    }
  }

  let runner: ExecutionFile
  switch (language) {
    case 'java':
      runner = { name: runnerFile, content: javaLldRunner(spec.className, mode, delimiter) }
      break
    case 'python':
      runner = { name: runnerFile, content: pythonLldRunner(spec, mode, delimiter) }
      break
    case 'typescript':
      runner = { name: runnerFile, content: typescriptLldRunner(spec, delimiter) }
      break
  }
  const candidate: ExecutionFile[] = Object.entries(files).map(([name, file]) => ({
    name,
    content: file.content,
  }))
  return { files: [runner, ...candidate, dataFile], tests, scenarios }
}
