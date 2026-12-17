import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  LldRoundConfigSchema,
  type ExecuteRequest,
  type LldRoundConfig,
  type SupportedLanguage,
} from '@ip/shared'
import { LiveWorkspaceCache } from '../../src/context/liveWorkspaceCache'
import { ExecutionService } from '../../src/execution/executionService'
import { FakeCodeRunner, okOutput, type FakeResponder } from '../../src/execution/fakeRunner'
import { lldStarterFilesFor } from '../../src/execution/lld/harness'
import { CodeRunnerRegistry } from '../../src/execution/registry'
import { createLogger } from '../../src/logger'
import { codeWorkspace } from '../../src/rounds/workspaces'
import { createTestDb, interviewInput, type TestDb } from '../db/helpers'
import { counterSpec, goodCounter } from './fixtures/lldProblems'
import { simulateLldStress, simulateLldTests } from './support/simulateLld'

let db: TestDb
beforeEach(() => {
  db = createTestDb()
})
afterEach(() => {
  db.handle.close()
})

interface Setup {
  service: ExecutionService
  runner: FakeCodeRunner
  workspaces: LiveWorkspaceCache
  interviewId: string
}

function setup(
  config: Partial<LldRoundConfig> = {},
  options: {
    withProblem?: boolean
    responder?: FakeResponder
    languages?: readonly SupportedLanguage[]
  } = {},
): Setup {
  const withProblem = options.withProblem ?? true
  const parsed = LldRoundConfigSchema.parse({ language: 'typescript', ...config })
  if (withProblem) {
    db.repos.problems.upsert({
      id: 'lld-counter',
      roundType: 'lld',
      slug: 'counter',
      title: 'Capped counter',
      difficulty: 'easy',
      topics: ['solid'],
      promptMarkdown: 'Count, up to a cap.',
      starterFiles: lldStarterFilesFor(counterSpec),
      testHarness: counterSpec,
      interviewerGuideMd: 'secret guide',
    })
  }
  const interview = db.repos.interviews.create({
    ...interviewInput(),
    roundType: 'lld',
    config: parsed,
    problemId: withProblem ? 'lld-counter' : null,
  })
  const workspaces = new LiveWorkspaceCache({
    repos: db.repos,
    initialState: () =>
      codeWorkspace(
        withProblem ? (db.repos.problems.getById('lld-counter') ?? null) : null,
        parsed.language,
      ),
  })
  const runner = new FakeCodeRunner(
    options.responder ??
      ((request) =>
        request.files.some((f) => f.name === 'ip_stress.txt')
          ? simulateLldStress(request)
          : simulateLldTests(request, goodCounter)),
    'fake',
    options.languages ?? 'all',
  )
  const service = new ExecutionService({
    repos: db.repos,
    workspaces,
    runners: new CodeRunnerRegistry([runner], 'fake'),
    log: createLogger('silent'),
  })
  return { service, runner, workspaces, interviewId: interview.id }
}

const run = (s: Setup, request: Partial<ExecuteRequest> & Pick<ExecuteRequest, 'runKind'>) =>
  s.service.execute(s.interviewId, request as ExecuteRequest)

const testNames = (s: Setup): string[] =>
  (
    s.runner.calls[0]?.files
      .find((f) => f.name === 'ip_tests.txt')
      ?.content.split('\n')
      .filter((l) => l !== '') ?? []
  ).map((l) => String((JSON.parse(l) as { i: number }).i))

describe('ExecutionService: design rounds, code expectation', () => {
  it('full_runnable runs the core and the extended tests', async () => {
    const s = setup({ codeExpectation: 'full_runnable' })
    const result = await run(s, { runKind: 'sample_tests' })
    expect(result.verdict).toBe('Accepted')
    expect(result.testResults?.map((t) => t.name)).toEqual([
      'Adds',
      'Stops at the cap',
      'Reset and a failing call',
    ])
    expect(testNames(s)).toEqual(['0', '1', '2'])
  })

  it('skeleton_and_core runs the core tests only', async () => {
    const s = setup({ codeExpectation: 'skeleton_and_core' })
    const result = await run(s, { runKind: 'sample_tests' })
    expect(result.testResults?.map((t) => t.name)).toEqual(['Adds', 'Stops at the cap'])
    expect(testNames(s)).toEqual(['0', '1'])
  })

  it('interfaces_and_pseudocode turns execution off', async () => {
    const s = setup({ codeExpectation: 'interfaces_and_pseudocode' })
    for (const runKind of ['sample_tests', 'custom_stdin', 'concurrency_stress'] as const) {
      await expect(run(s, { runKind })).rejects.toMatchObject({
        status: 409,
        code: 'EXECUTION_DISABLED',
      })
    }
    expect(s.runner.calls).toHaveLength(0)
  })

  it('stores the run and makes it the latest execution', async () => {
    const s = setup()
    const result = await run(s, { runKind: 'sample_tests' })
    expect(s.workspaces.get(s.interviewId).latestExecution?.id).toBe(result.id)
    expect(db.repos.executions.getById(result.id)).toMatchObject({
      verdict: 'Accepted',
      runKind: 'sample_tests',
    })
  })

  it('sends the candidate files and the starter, never the expected values', async () => {
    const s = setup()
    await run(s, { runKind: 'sample_tests' })
    const sent = s.runner.calls[0]!
    expect(sent.language).toBe('typescript')
    expect(sent.files[0]?.name).toBe('IpLldRunner.ts')
    expect(sent.files.find((f) => f.name === 'CappedCounter.ts')?.content).toContain('TODO')
    expect(JSON.stringify(sent.files.map((f) => f.content))).not.toContain('"expect"')
  })

  it('hidden tests do not exist in a design round', async () => {
    const s = setup()
    await expect(run(s, { runKind: 'hidden_tests' })).rejects.toMatchObject({ status: 400 })
  })

  it('tells a candidate who deleted the facade file what to restore', async () => {
    const s = setup()
    s.workspaces.applyPatch(s.interviewId, { deletedFiles: ['CappedCounter.ts'] })
    await expect(run(s, { runKind: 'sample_tests' })).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining('CappedCounter.ts') as unknown as string,
    })
  })

  it('runs the candidate program for Run and needs no problem for it', async () => {
    const s = setup({}, { withProblem: false, responder: () => okOutput('1\n') })
    s.workspaces.applyPatch(s.interviewId, {
      files: { 'solution.ts': { language: 'typescript', content: 'console.log(1)' } },
      activeFilePath: 'solution.ts',
    })
    const result = await run(s, { runKind: 'custom_stdin' })
    expect(result.runKind).toBe('custom_stdin')
    expect(s.runner.calls).toHaveLength(1)
  })

  it('has no tests to run without a problem', async () => {
    const s = setup({}, { withProblem: false })
    await expect(run(s, { runKind: 'sample_tests' })).rejects.toMatchObject({ status: 400 })
  })

  it('does not offer tests in a language the problem lacks', async () => {
    const s = setup({ language: 'go' })
    await expect(run(s, { runKind: 'sample_tests' })).rejects.toMatchObject({
      status: 422,
      code: 'UNSUPPORTED_LANGUAGE',
    })
  })
})

describe('ExecutionService: design rounds, concurrency', () => {
  it.each(['none', 'conceptual_discussion'] as const)(
    'refuses a stress run when concurrency is %s',
    async (concurrencyMode) => {
      const s = setup({ concurrencyMode, language: 'java' })
      await expect(run(s, { runKind: 'concurrency_stress' })).rejects.toMatchObject({
        status: 409,
        code: 'EXECUTION_DISABLED',
      })
      expect(s.runner.calls).toHaveLength(0)
    },
  )

  it('runs the stress scenarios in executable mode with the longer time limit', async () => {
    const s = setup({ concurrencyMode: 'executable_stress_test', language: 'java' })
    const result = await run(s, { runKind: 'concurrency_stress' })
    expect(result.verdict).toBe('Accepted')
    expect(result.runKind).toBe('concurrency_stress')
    expect(result.testResults?.map((t) => t.name)).toEqual(['Many adders'])
    expect(s.runner.calls[0]).toMatchObject({ language: 'java', runTimeoutMs: 12_000 })
    expect(s.runner.calls[0]?.files.some((f) => f.name === 'ip_stress.txt')).toBe(true)
  })

  it('reports Race Detected with the reason from the sandbox', async () => {
    const s = setup(
      { concurrencyMode: 'executable_stress_test', language: 'java' },
      {
        responder: (request) =>
          simulateLldStress(request, () => ({
            ok: false,
            detail: 'round 2: value() returned 77, but 80 is required',
          })),
      },
    )
    const result = await run(s, { runKind: 'concurrency_stress' })
    expect(result.verdict).toBe('Race Detected')
    expect(result.testResults?.[0]?.error).toContain('returned 77')
    expect(s.workspaces.get(s.interviewId).latestExecution?.verdict).toBe('Race Detected')
  })

  it('needs a language with real threads', async () => {
    const s = setup({ concurrencyMode: 'executable_stress_test', language: 'typescript' })
    await expect(run(s, { runKind: 'concurrency_stress' })).rejects.toMatchObject({
      status: 422,
      code: 'UNSUPPORTED_LANGUAGE',
    })
  })

  it('can still run the facade tests while stress runs are on', async () => {
    const s = setup({ concurrencyMode: 'executable_stress_test', language: 'typescript' })
    const result = await run(s, { runKind: 'sample_tests' })
    expect(result.verdict).toBe('Accepted')
  })
})
