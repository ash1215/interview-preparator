import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { DsaRoundConfig, ExecuteRequest } from '@ip/shared'
import { LiveWorkspaceCache } from '../../src/context/liveWorkspaceCache'
import { ExecutionService } from '../../src/execution/executionService'
import { FakeCodeRunner, okOutput, type FakeResponder } from '../../src/execution/fakeRunner'
import { starterFilesFor } from '../../src/execution/harness'
import { CodeRunnerRegistry } from '../../src/execution/registry'
import { SandboxError } from '../../src/execution/types'
import { createLogger } from '../../src/logger'
import { codeWorkspace } from '../../src/rounds/workspaces'
import { createTestDb, interviewInput, type TestDb } from '../db/helpers'
import { twoSum } from './fixtures/functionProblems'
import { casesOf, simulateRun } from './support/simulate'

let db: TestDb

beforeEach(() => {
  db = createTestDb()
})
afterEach(() => {
  db.handle.close()
})

const solveTwoSum = (args: unknown[]): unknown => {
  const [nums, target] = args as [number[], number]
  for (let i = 0; i < nums.length; i++) {
    for (let j = i + 1; j < nums.length; j++) if (nums[i]! + nums[j]! === target) return [i, j]
  }
  return []
}

interface Setup {
  service: ExecutionService
  runner: FakeCodeRunner
  workspaces: LiveWorkspaceCache
  interviewId: string
}

function setup(
  options: {
    config?: Partial<DsaRoundConfig>
    status?: 'active' | 'paused' | 'completed'
    withProblem?: boolean
    roundType?: 'dsa' | 'lld' | 'hld'
    responder?: FakeResponder
    languages?: ConstructorParameters<typeof FakeCodeRunner>[2]
  } = {},
): Setup {
  const withProblem = options.withProblem ?? true
  if (withProblem) {
    db.repos.problems.upsert({
      id: 'p-two-sum',
      roundType: 'dsa',
      slug: 'two-sum',
      title: 'Two Sum',
      difficulty: 'easy',
      topics: ['arrays'],
      promptMarkdown: 'Find two numbers.',
      starterFiles: starterFilesFor(twoSum.spec),
      testHarness: twoSum.spec,
      interviewerGuideMd: 'secret guide',
    })
  }
  const base = interviewInput()
  const interview = db.repos.interviews.create({
    ...base,
    roundType: options.roundType ?? 'dsa',
    status: options.status ?? 'active',
    problemId: withProblem ? 'p-two-sum' : null,
    config: { ...(base.config as DsaRoundConfig), ...options.config },
  })
  const workspaces = new LiveWorkspaceCache({
    repos: db.repos,
    initialState: () => {
      const problem = withProblem ? (db.repos.problems.getById('p-two-sum') ?? null) : null
      return codeWorkspace(problem, (options.config?.language ?? 'python') as string)
    },
  })
  const runner = new FakeCodeRunner(
    options.responder ??
      ((request) => simulateRun(request, twoSum.spec, (args) => solveTwoSum(args))),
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

describe('ExecutionService: function problems', () => {
  it('runs the samples and records the result as the latest execution', async () => {
    const s = setup()
    const result = await run(s, { runKind: 'sample_tests' })
    expect(result.verdict).toBe('Accepted')
    expect(result.runKind).toBe('sample_tests')
    expect(result.testResults?.map((t) => t.name)).toEqual(['Sample 1', 'Sample 2'])

    expect(s.workspaces.get(s.interviewId).latestExecution?.id).toBe(result.id)
    const stored = db.repos.executions.getById(result.id)
    expect(stored).toMatchObject({
      interviewId: s.interviewId,
      verdict: 'Accepted',
      runnerId: 'fake',
    })
  })

  it('sends the candidate code and the sample arguments, never the answers', async () => {
    const s = setup()
    await run(s, { runKind: 'sample_tests' })
    const sent = s.runner.calls[0]!
    expect(sent.language).toBe('python')
    expect(sent.files[0]?.name).toBe('__runner__.py')
    expect(sent.files.find((f) => f.name === 'solution.py')?.content).toContain('def two_sum')
    expect(casesOf(sent).map((c) => c.args)).toEqual(twoSum.spec.samples.map((c) => c.args))
    expect(JSON.stringify(sent)).not.toContain('"expected"')
    expect(sent).toMatchObject({ compileTimeoutMs: 10_000, runTimeoutMs: 5_000 })
  })

  it('adds the hidden cases for a full run and shows only pass or fail for them', async () => {
    const s = setup()
    const result = await run(s, { runKind: 'hidden_tests' })
    expect(casesOf(s.runner.calls[0]!)).toHaveLength(4)
    expect(result.verdict).toBe('Accepted')
    expect(result.testResults?.slice(2)).toEqual([
      { name: 'Hidden 1', passed: true, hidden: true },
      { name: 'Hidden 2', passed: true, hidden: true },
    ])
  })

  it('reports a wrong answer', async () => {
    const s = setup({ responder: (request) => simulateRun(request, twoSum.spec, () => [0, 0]) })
    const result = await run(s, { runKind: 'sample_tests' })
    expect(result.verdict).toBe('Wrong Answer')
    expect(result.testResults?.[0]).toMatchObject({ expected: '[0,1]', actual: '[0,0]' })
  })

  it('uses the editor content that came with the request', async () => {
    const s = setup()
    await run(s, {
      runKind: 'sample_tests',
      patch: {
        files: {
          'solution.py': { language: 'python', content: 'def two_sum(n, t):\n    return []\n' },
        },
      },
    })
    expect(s.runner.calls[0]?.files.find((f) => f.name === 'solution.py')?.content).toBe(
      'def two_sum(n, t):\n    return []\n',
    )
    expect(s.workspaces.get(s.interviewId).files['solution.py']?.content).toContain('return []')
  })

  it('rejects an editor patch that breaks a limit', async () => {
    const s = setup()
    const files = Object.fromEntries(
      Array.from({ length: 31 }, (_, i) => [`f${i}.py`, { language: 'python', content: '' }]),
    )
    await expect(run(s, { runKind: 'sample_tests', patch: { files } })).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_ERROR',
    })
    expect(s.runner.calls).toHaveLength(0)
  })

  it('runs another language when asked, from that language solution file', async () => {
    const s = setup()
    await run(s, {
      runKind: 'sample_tests',
      language: 'javascript',
      patch: {
        files: { 'solution.js': { language: 'javascript', content: twoSum.solutions.javascript } },
      },
    })
    const sent = s.runner.calls[0]!
    expect(sent.language).toBe('javascript')
    expect(sent.files[0]?.name).toBe('solution.js')
  })

  it('asks for the solution file when the workspace has none for the language', async () => {
    const s = setup()
    await expect(run(s, { runKind: 'sample_tests', language: 'java' })).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining('Solution.java'),
    })
  })

  it('refuses tests for a language without a harness', async () => {
    const s = setup()
    await expect(run(s, { runKind: 'sample_tests', language: 'rust' })).rejects.toMatchObject({
      status: 422,
      code: 'UNSUPPORTED_LANGUAGE',
    })
  })

  it('refuses a language the runner cannot run', async () => {
    const s = setup({ languages: ['javascript'] })
    await expect(run(s, { runKind: 'sample_tests' })).rejects.toMatchObject({
      status: 422,
      code: 'UNSUPPORTED_LANGUAGE',
    })
  })

  it('runs one custom case from JSON arguments and shows the value', async () => {
    const s = setup()
    const result = await run(s, { runKind: 'custom_stdin', customInput: '[[1,2,3], 5]' })
    expect(result.verdict).toBe('ok')
    expect(result.testResults).toEqual([
      { name: 'Custom input', passed: true, hidden: false, actual: '[1,2]' },
    ])
    expect(casesOf(s.runner.calls[0]!)[0]?.args).toEqual([[1, 2, 3], 5])
  })

  it('falls back to the first sample for an empty custom input', async () => {
    const s = setup()
    await run(s, { runKind: 'custom_stdin', customInput: '  ' })
    expect(casesOf(s.runner.calls[0]!)[0]?.args).toEqual(twoSum.spec.samples[0]?.args)
  })

  it.each([
    ['not json', 'JSON array'],
    ['[1]', '2 argument'],
    ['{"a":1}', 'JSON array'],
    ['["x", 5]', 'nums: int[]'],
    ['[[1.5], 5]', 'nums: int[]'],
    ['[[1], 99999999999]', 'target: int'],
  ])('rejects the custom input %s', async (input, message) => {
    const s = setup()
    await expect(run(s, { runKind: 'custom_stdin', customInput: input })).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining(message),
    })
    expect(s.runner.calls).toHaveLength(0)
  })

  it('runs a custom input as a plain program when the language has no harness', async () => {
    const s = setup({ responder: () => okOutput('printed\n') })
    const result = await run(s, {
      runKind: 'custom_stdin',
      language: 'rust',
      customInput: 'data',
      patch: {
        files: { 'main.rs': { language: 'rust', content: 'fn main() {}' } },
        activeFilePath: 'main.rs',
      },
    })
    expect(result.verdict).toBe('ok')
    expect(result.stdout).toBe('printed\n')
    expect(s.runner.calls[0]).toMatchObject({ language: 'rust', stdin: 'data' })
    expect(s.runner.calls[0]?.files[0]?.name).toBe('main.rs')
  })
})

describe('ExecutionService: problems without a signature', () => {
  it('runs the active file as a program with the given input', async () => {
    const s = setup({ withProblem: false, responder: () => okOutput('42\n') })
    const result = await run(s, { runKind: 'custom_stdin', customInput: '21' })
    expect(result).toMatchObject({ verdict: 'ok', stdout: '42\n' })
    const sent = s.runner.calls[0]!
    expect(sent.stdin).toBe('21')
    expect(sent.files.map((f) => f.name)).toEqual(['solution.py'])
  })

  it('puts the active file first', async () => {
    const s = setup({ withProblem: false, responder: () => okOutput('') })
    await run(s, {
      runKind: 'custom_stdin',
      patch: {
        files: {
          'util.py': { language: 'python', content: 'x = 1' },
          'main.py': { language: 'python', content: 'import util' },
        },
        activeFilePath: 'main.py',
      },
    })
    expect(s.runner.calls[0]?.files.map((f) => f.name)).toEqual([
      'main.py',
      'solution.py',
      'util.py',
    ])
  })

  it('has no tests to run', async () => {
    const s = setup({ withProblem: false })
    await expect(run(s, { runKind: 'sample_tests' })).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining('no tests'),
    })
  })

  it('reports a nonzero exit as a runtime error', async () => {
    const s = setup({
      withProblem: false,
      responder: () =>
        okOutput('', {
          run: {
            exitCode: 1,
            signal: null,
            stdout: '',
            stderr: 'Traceback\n',
            timedOut: false,
            oomKilled: false,
            outputLimitExceeded: false,
          },
        }),
    })
    const result = await run(s, { runKind: 'custom_stdin' })
    expect(result.verdict).toBe('Runtime Error')
    expect(result.stderr).toContain('Traceback')
  })
})

describe('ExecutionService: rules', () => {
  it('does not run when execution is off', async () => {
    const s = setup({ config: { executionMode: 'dry_run_no_exec' } })
    await expect(run(s, { runKind: 'custom_stdin' })).rejects.toMatchObject({
      status: 409,
      code: 'EXECUTION_DISABLED',
    })
    expect(s.runner.calls).toHaveLength(0)
  })

  it('allows only custom runs when tests are off', async () => {
    const s = setup({ config: { executionMode: 'runnable_custom_only' } })
    await expect(run(s, { runKind: 'sample_tests' })).rejects.toMatchObject({
      code: 'EXECUTION_DISABLED',
    })
    await expect(run(s, { runKind: 'hidden_tests' })).rejects.toMatchObject({
      code: 'EXECUTION_DISABLED',
    })
    expect((await run(s, { runKind: 'custom_stdin' })).verdict).toBe('ok')
  })

  it.each(['paused', 'completed'] as const)('does not run in a %s interview', async (status) => {
    const s = setup({ status })
    await expect(run(s, { runKind: 'sample_tests' })).rejects.toMatchObject({
      status: 409,
      code: 'INTERVIEW_NOT_ACTIVE',
    })
  })

  it('does not know an interview that does not exist', async () => {
    const s = setup()
    await expect(
      s.service.execute('missing', { runKind: 'sample_tests' } as ExecuteRequest),
    ).rejects.toMatchObject({ status: 404 })
  })

  it('runs code in DSA and design rounds only', async () => {
    const s = setup({ roundType: 'hld' })
    await expect(run(s, { runKind: 'custom_stdin' })).rejects.toMatchObject({ status: 400 })
  })

  it('does not run stress tests in a DSA round', async () => {
    const s = setup()
    await expect(run(s, { runKind: 'concurrency_stress' })).rejects.toMatchObject({ status: 400 })
    expect(s.runner.calls).toHaveLength(0)
  })

  it('allows one run at a time per interview', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    const s = setup({
      responder: async (request) => {
        await gate
        return simulateRun(request, twoSum.spec, (args) => solveTwoSum(args))
      },
    })
    const first = run(s, { runKind: 'sample_tests' })
    await expect(run(s, { runKind: 'sample_tests' })).rejects.toMatchObject({
      status: 409,
      code: 'CONFLICT',
    })
    release()
    expect((await first).verdict).toBe('Accepted')
    // The slot is free again afterwards.
    expect((await run(s, { runKind: 'sample_tests' })).verdict).toBe('Accepted')
  })

  it('frees the slot when a run fails', async () => {
    let first = true
    const s = setup({
      responder: (request) => {
        if (first) {
          first = false
          throw new SandboxError('SANDBOX_UNAVAILABLE', 'down')
        }
        return simulateRun(request, twoSum.spec, (args) => solveTwoSum(args))
      },
    })
    await expect(run(s, { runKind: 'sample_tests' })).rejects.toBeTruthy()
    expect((await run(s, { runKind: 'sample_tests' })).verdict).toBe('Accepted')
  })

  it('maps sandbox failures to 503 and 504', async () => {
    const down = setup({
      responder: () => {
        throw new SandboxError('SANDBOX_UNAVAILABLE', 'not reachable')
      },
    })
    await expect(run(down, { runKind: 'sample_tests' })).rejects.toMatchObject({
      status: 503,
      code: 'SANDBOX_UNAVAILABLE',
    })
    expect(db.repos.executions.listByInterview(down.interviewId)).toEqual([])

    db.handle.close()
    db = createTestDb()
    const slow = setup({
      responder: () => {
        throw new SandboxError('SANDBOX_TIMEOUT', 'slow')
      },
    })
    await expect(run(slow, { runKind: 'sample_tests' })).rejects.toMatchObject({
      status: 504,
      code: 'SANDBOX_TIMEOUT',
    })
  })

  it('does not hide a bug of its own as a sandbox failure', async () => {
    const s = setup({
      responder: () => {
        throw new TypeError('bug')
      },
    })
    await expect(run(s, { runKind: 'sample_tests' })).rejects.toBeInstanceOf(TypeError)
  })

  it('gives later runs their own result and keeps the history', async () => {
    const s = setup()
    const a = await run(s, { runKind: 'sample_tests' })
    const b = await run(s, { runKind: 'hidden_tests' })
    expect(b.id).not.toBe(a.id)
    expect(s.workspaces.get(s.interviewId).latestExecution?.id).toBe(b.id)
    expect(db.repos.executions.listByInterview(s.interviewId)).toHaveLength(2)
  })
})
