import { describe, expect, it } from 'vitest'
import { lldFacadeFile, type VirtualFile } from '@ip/shared'
import type { ExecutionRequest } from '../../src/execution/types'
import { HarnessError } from '../../src/execution/harness'
import {
  LLD_STRESS_FILE,
  LLD_TESTS_FILE,
  buildLldHarness,
  lldStarterFilesFor,
  lldStarterFor,
} from '../../src/execution/lld/harness'
import { interpretLldStress, interpretLldTests } from '../../src/execution/lld/interpret'
import { runLldSolution } from '../../src/execution/lld/run'
import { FakeCodeRunner, okOutput } from '../../src/execution/fakeRunner'
import { counterSpec, goodCounter } from './fixtures/lldProblems'
import { event } from './support/simulate'
import { simulateLldStress, simulateLldTests } from './support/simulateLld'

const DELIMITER = '__IP_0123456789abcdef__'
const file = (language: string, content: string): VirtualFile => ({ language, content })
const javaFiles = { 'CappedCounter.java': file('java', 'public class CappedCounter {}') }

/** The request the service would send for `counterSpec`, so the simulated sandbox reads real files. */
function requestFor(
  language: 'java' | 'python' | 'typescript',
  mode: 'tests' | 'stress',
): ExecutionRequest {
  const facade = lldFacadeFile(counterSpec, language)
  const built = buildLldHarness({
    spec: counterSpec,
    language,
    mode,
    files: { [facade]: file(language, 'x') },
    tiers: ['core', 'extended'],
    delimiter: DELIMITER,
  })
  return { language, files: built.files, compileTimeoutMs: 1, runTimeoutMs: 1, memoryLimitBytes: 1 }
}

describe('buildLldHarness', () => {
  const build = (overrides: Partial<Parameters<typeof buildLldHarness>[0]> = {}) =>
    buildLldHarness({
      spec: counterSpec,
      language: 'java',
      mode: 'tests',
      files: javaFiles,
      tiers: ['core', 'extended'],
      delimiter: DELIMITER,
      ...overrides,
    })

  it('puts the runner first, then the candidate files, then the data file', () => {
    const built = build()
    expect(built.files.map((f) => f.name)).toEqual([
      'IpLldRunner.java',
      'CappedCounter.java',
      LLD_TESTS_FILE,
    ])
    expect(built.files[0]?.content).toContain(DELIMITER)
  })

  it('sends the calls but never the expected values', () => {
    const data = build().files.at(-1)?.content ?? ''
    const first = JSON.parse(data.split('\n')[0] ?? '{}') as Record<string, unknown>
    expect(first).toEqual({
      i: 0,
      construct: [10],
      steps: [
        { call: 'add', args: [3] },
        { call: 'add', args: [4] },
        { call: 'value', args: [] },
      ],
    })
    expect(data).not.toContain('expect')
  })

  it('keeps the expected values for the comparison, and skips what has no expectation', () => {
    const { tests } = build()
    expect(tests[2]?.steps.map((s) => [s.call, s.expect, s.throws])).toEqual([
      ['add', '2', false],
      ['reset', null, false],
      ['value', '0', false],
      ['fail', null, true],
    ])
  })

  it('runs only the core tests when asked', () => {
    const built = build({ tiers: ['core'] })
    expect(built.tests.map((t) => t.name)).toEqual(['Adds', 'Stops at the cap'])
    expect(built.files.at(-1)?.content.split('\n')).toHaveLength(2)
  })

  it('builds stress scenarios with their rule', () => {
    const built = build({ mode: 'stress' })
    expect(built.scenarios).toEqual([{ index: 0, name: 'Many adders' }])
    const data = built.files.at(-1)
    expect(data?.name).toBe(LLD_STRESS_FILE)
    const line = JSON.parse(data?.content ?? '{}') as Record<string, unknown>
    expect(line).toMatchObject({
      threads: 8,
      rounds: 5,
      iterations: 10,
      resultCount: null,
      final: [{ call: 'value', args: [], expect: '80' }],
    })
  })

  it('names the file to create when the facade is missing', () => {
    expect(() => build({ files: { 'Other.java': file('java', '') } })).toThrow(HarnessError)
    expect(() => build({ files: { 'Other.java': file('java', '') } })).toThrow(
      /CappedCounter\.java/,
    )
  })

  it('refuses a candidate file that collides with a runner file', () => {
    expect(() => build({ files: { ...javaFiles, 'IpLldRunner.java': file('java', '') } })).toThrow(
      /IpLldRunner\.java is used by the test runner/,
    )
    expect(() => build({ files: { ...javaFiles, [LLD_TESTS_FILE]: file('java', '') } })).toThrow(
      /used by the test runner/,
    )
  })

  it('looks for snake_case file names in Python and class names in TypeScript', () => {
    const py = build({
      language: 'python',
      files: { 'capped_counter.py': file('python', 'class CappedCounter: ...') },
    })
    expect(py.files[0]?.name).toBe('__lld_runner__.py')
    const ts = build({
      language: 'typescript',
      files: { 'CappedCounter.ts': file('typescript', 'export class CappedCounter {}') },
    })
    expect(ts.files[0]?.name).toBe('IpLldRunner.ts')
  })
})

describe('starters', () => {
  it('create the facade file with a stub for every method, in each language', () => {
    const java = lldStarterFor(counterSpec, 'java')
    expect(java.path).toBe('CappedCounter.java')
    for (const name of ['add', 'value', 'reset', 'fail']) expect(java.content).toContain(name)
    expect(lldStarterFor(counterSpec, 'python').path).toBe('capped_counter.py')
    expect(lldStarterFor(counterSpec, 'typescript').path).toBe('CappedCounter.ts')
    expect(lldStarterFor(counterSpec, 'python').content).toContain('TODO')
  })

  it('are keyed by language and cover every test language of the problem', () => {
    expect(Object.keys(lldStarterFilesFor(counterSpec)).sort()).toEqual([
      'java',
      'python',
      'typescript',
    ])
  })
})

describe('interpretLldTests', () => {
  const tests = () =>
    buildLldHarness({
      spec: counterSpec,
      language: 'typescript',
      mode: 'tests',
      files: { 'CappedCounter.ts': file('typescript', 'x') },
      tiers: ['core', 'extended'],
      delimiter: DELIMITER,
    }).tests
  const interpret = (raw: ReturnType<typeof okOutput>) =>
    interpretLldTests({
      raw,
      runnerId: 'fake',
      language: 'typescript',
      runKind: 'sample_tests',
      delimiter: DELIMITER,
      runTimeoutMs: 6000,
      tests: tests(),
    })
  const request = requestFor('typescript', 'tests')

  it('accepts when every step returns what is required', () => {
    const result = interpret(simulateLldTests(request, goodCounter))
    expect(result.verdict).toBe('Accepted')
    expect(result.testResults?.map((t) => t.passed)).toEqual([true, true, true])
  })

  it('reports the first step with a wrong value as Wrong Answer', () => {
    const result = interpret(
      simulateLldTests(request, ([cap]) => {
        const facade = goodCounter([cap])
        let total = 0
        facade.add = ((by: number) => (total += by)) as never // forgets the cap
        facade.value = (() => total) as never
        return facade
      }),
    )
    expect(result.verdict).toBe('Wrong Answer')
    const failed = result.testResults?.find((t) => !t.passed)
    expect(failed).toMatchObject({
      name: 'Stops at the cap',
      error: 'step 2: add(4)',
      expected: '5',
      actual: '8',
    })
  })

  it('reports an exception as a Runtime Error that names the step', () => {
    const result = interpret(
      simulateLldTests(request, (c) => ({
        ...goodCounter(c),
        value: () => {
          throw new TypeError('boom')
        },
      })),
    )
    expect(result.verdict).toBe('Runtime Error')
    expect(result.testResults?.[0]?.error).toContain('step 3: value() threw TypeError: boom')
  })

  it('wants a step that must throw to throw', () => {
    const result = interpret(
      simulateLldTests(request, (c) => ({ ...goodCounter(c), fail: () => 1 })),
    )
    expect(result.verdict).toBe('Wrong Answer')
    expect(result.testResults?.[2]?.error).toBe('step 4: fail() should have thrown')
  })

  it('reports a constructor that throws', () => {
    const result = interpret(
      simulateLldTests(request, () => {
        throw new Error('no cap')
      }),
    )
    expect(result.verdict).toBe('Runtime Error')
    expect(result.testResults?.[0]?.error).toContain('creating the object threw')
  })

  it('treats a run that stops early as unfinished tests', () => {
    const result = interpret(simulateLldTests(request, goodCounter, { stopAfter: 1, done: false }))
    expect(result.verdict).toBe('Runtime Error')
    expect(result.testResults?.map((t) => t.error)).toEqual([undefined, 'not run', 'not run'])
    expect(result.stderr).toContain('1 of 3 tests finished')
  })

  it('reports a timeout as TLE', () => {
    const raw = simulateLldTests(request, goodCounter, { stopAfter: 1, done: false })
    if (!raw.run) throw new Error('expected a run')
    raw.run.timedOut = true
    expect(interpret(raw).verdict).toBe('TLE')
  })

  it('reports a compile failure and a missing class', () => {
    const compile = interpret({
      compile: { exitCode: 1, output: 'CappedCounter.java:3: error: oops', timedOut: false },
      durationMs: 3,
    })
    expect(compile.verdict).toBe('Compile Error')
    expect(compile.compileOutput).toContain('oops')

    const fatal = interpret(
      okOutput(event(DELIMITER, { fatal: 'CappedCounter.ts must export a class' })),
    )
    expect(fatal.verdict).toBe('Runtime Error')
    expect(fatal.stderr).toContain('must export a class')
  })

  it('keeps what the candidate printed apart from the markers', () => {
    const result = interpret(simulateLldTests(request, goodCounter, { userOutput: 'debug line\n' }))
    expect(result.stdout).toContain('debug line')
    expect(result.stdout).not.toContain(DELIMITER)
  })
})

describe('interpretLldStress', () => {
  const scenarios = [{ index: 0, name: 'Many adders' }]
  const request = requestFor('java', 'stress')
  const interpret = (raw: ReturnType<typeof okOutput>) =>
    interpretLldStress({
      raw,
      runnerId: 'fake',
      language: 'java',
      runKind: 'concurrency_stress',
      delimiter: DELIMITER,
      runTimeoutMs: 12_000,
      scenarios,
    })

  it('accepts a scenario that held', () => {
    const result = interpret(simulateLldStress(request))
    expect(result.verdict).toBe('Accepted')
    expect(result.runKind).toBe('concurrency_stress')
    expect(result.testResults?.[0]).toMatchObject({ name: 'Many adders', passed: true })
  })

  it('names a broken rule as Race Detected and keeps the reason', () => {
    const result = interpret(
      simulateLldStress(request, () => ({
        ok: false,
        detail: 'round 3: value() returned 77, but 80 is required',
      })),
    )
    expect(result.verdict).toBe('Race Detected')
    expect(result.testResults?.[0]?.error).toContain('returned 77')
  })

  it('reports a scenario that could not run as a Runtime Error', () => {
    const result = interpret(simulateLldStress(request, () => ({ error: 'the smoke pass threw' })))
    expect(result.verdict).toBe('Runtime Error')
  })

  it('prefers the race found over a timeout that came after it', () => {
    const raw = simulateLldStress(request, () => ({ ok: false, detail: 'deadlock' }), {
      done: false,
    })
    if (!raw.run) throw new Error('expected a run')
    raw.run.timedOut = true
    expect(interpret(raw).verdict).toBe('Race Detected')
  })

  it('reports a bare timeout as TLE', () => {
    const raw = okOutput('')
    if (!raw.run) throw new Error('expected a run')
    raw.run.timedOut = true
    const result = interpret(raw)
    expect(result.verdict).toBe('TLE')
    expect(result.stderr).toContain('Time limit exceeded')
  })
})

describe('runLldSolution', () => {
  it('builds, runs and interprets in one step', async () => {
    const runner = new FakeCodeRunner((req) => simulateLldTests(req, goodCounter), 'fake')
    const result = await runLldSolution(
      runner,
      counterSpec,
      'typescript',
      {
        'CappedCounter.ts': file('typescript', 'export class CappedCounter {}'),
      },
      { mode: 'tests', tiers: ['core'] },
    )
    expect(result.verdict).toBe('Accepted')
    expect(result.testResults).toHaveLength(2)
    expect(runner.calls[0]).toMatchObject({ language: 'typescript', runTimeoutMs: 6000 })
  })

  it('gives a stress run the longer time limit', async () => {
    const runner = new FakeCodeRunner((req) => simulateLldStress(req), 'fake')
    const result = await runLldSolution(runner, counterSpec, 'java', javaFiles, { mode: 'stress' })
    expect(result.verdict).toBe('Accepted')
    expect(runner.calls[0]?.runTimeoutMs).toBe(12_000)
  })
})
