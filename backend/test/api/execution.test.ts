import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FakeCodeRunner } from '../../src/execution/fakeRunner'
import { starterFilesFor } from '../../src/execution/harness'
import { CodeRunnerRegistry } from '../../src/execution/registry'
import { SandboxError } from '../../src/execution/types'
import { twoSum } from '../execution/fixtures/functionProblems'
import { simulateRun } from '../execution/support/simulate'
import { startTestBackend, type TestBackend } from '../support/testBackend'

let t: TestBackend
let runner: FakeCodeRunner
let failWith: SandboxError | undefined

beforeEach(async () => {
  failWith = undefined
  runner = new FakeCodeRunner((request) => {
    if (failWith) throw failWith
    return simulateRun(request, twoSum.spec, (args) => {
      const [nums, target] = args as [number[], number]
      return nums.flatMap((n, i) =>
        nums.indexOf(target - n) > i ? [i, nums.indexOf(target - n)] : [],
      )
    })
  })
  t = await startTestBackend({ runners: new CodeRunnerRegistry([runner], 'fake') })
  t.repos.problems.upsert({
    id: 'p-two-sum',
    roundType: 'dsa',
    slug: 'two-sum',
    title: 'Two Sum',
    difficulty: 'easy',
    topics: ['arrays'],
    promptMarkdown: 'Find two numbers.',
    starterFiles: starterFilesFor(twoSum.spec),
    testHarness: twoSum.spec,
    interviewerGuideMd: 'secret guide: use a hash map',
  })
})
afterEach(async () => {
  await t.close()
})

async function call(method: string, path: string, body?: unknown) {
  const res = await fetch(`${t.url}${path}`, {
    method,
    headers: body !== undefined ? { 'content-type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  return { status: res.status, json: text ? JSON.parse(text) : undefined }
}

async function createInterview(config: object = {}, problemId: string | null = 'p-two-sum') {
  const res = await call('POST', '/api/v1/interviews', {
    roundType: 'dsa',
    config: { language: 'python', ...config },
    ...(problemId ? { problemId } : {}),
  })
  expect(res.status).toBe(201)
  return res.json.data.id as string
}

describe('POST /interviews/:id/execute', () => {
  it('runs the sample tests and answers with the result', async () => {
    const id = await createInterview()
    const res = await call('POST', `/api/v1/interviews/${id}/execute`, { runKind: 'sample_tests' })
    expect(res.status).toBe(200)
    expect(res.json.data).toMatchObject({
      runKind: 'sample_tests',
      runnerId: 'fake',
      language: 'python',
      verdict: 'Accepted',
    })
    expect(res.json.data.testResults).toHaveLength(2)
    expect(t.repos.executions.listByInterview(id)).toHaveLength(1)
  })

  it('lets the next AI turn see the run: the live workspace holds it', async () => {
    const id = await createInterview()
    const res = await call('POST', `/api/v1/interviews/${id}/execute`, { runKind: 'hidden_tests' })
    const workspace = t.backend.orchestrator.workspaces.get(id)
    expect(workspace.latestExecution?.id).toBe(res.json.data.id)
  })

  it('never returns hidden expected values', async () => {
    const id = await createInterview()
    const res = await call('POST', `/api/v1/interviews/${id}/execute`, { runKind: 'hidden_tests' })
    const hidden = res.json.data.testResults.filter((r: { hidden: boolean }) => r.hidden)
    expect(hidden).toHaveLength(2)
    for (const r of hidden) expect(Object.keys(r).sort()).toEqual(['hidden', 'name', 'passed'])
  })

  it('validates the body', async () => {
    const id = await createInterview()
    const bad = await call('POST', `/api/v1/interviews/${id}/execute`, { runKind: 'nope' })
    expect(bad.status).toBe(400)
    expect(bad.json.error.code).toBe('VALIDATION_ERROR')
    const tooLong = await call('POST', `/api/v1/interviews/${id}/execute`, {
      runKind: 'custom_stdin',
      customInput: 'x'.repeat(20_001),
    })
    expect(tooLong.status).toBe(400)
  })

  it('rejects an id that is not an interview id', async () => {
    const res = await call('POST', '/api/v1/interviews/..%2Fetc/execute', {
      runKind: 'custom_stdin',
    })
    expect(res.status).toBe(400)
  })

  it('answers 404 for an unknown interview', async () => {
    const res = await call(
      'POST',
      '/api/v1/interviews/00000000-0000-4000-8000-000000000000/execute',
      {
        runKind: 'custom_stdin',
      },
    )
    expect(res.status).toBe(404)
  })

  it('answers 409 when execution is off', async () => {
    const id = await createInterview({ executionMode: 'dry_run_no_exec' })
    const res = await call('POST', `/api/v1/interviews/${id}/execute`, { runKind: 'custom_stdin' })
    expect(res.status).toBe(409)
    expect(res.json.error.code).toBe('EXECUTION_DISABLED')
    expect(runner.calls).toHaveLength(0)
  })

  it('answers 503 with a hint when the sandbox is down', async () => {
    failWith = new SandboxError('SANDBOX_UNAVAILABLE', 'The code runner is not reachable')
    const id = await createInterview()
    const res = await call('POST', `/api/v1/interviews/${id}/execute`, { runKind: 'sample_tests' })
    expect(res.status).toBe(503)
    expect(res.json.error).toMatchObject({
      code: 'SANDBOX_UNAVAILABLE',
      message: 'The code runner is not reachable',
    })
  })
})

describe('GET /interviews/:id/problem', () => {
  it('returns the problem without the guide or hidden cases', async () => {
    const id = await createInterview()
    const res = await call('GET', `/api/v1/interviews/${id}/problem`)
    expect(res.status).toBe(200)
    expect(res.json.data).toMatchObject({
      slug: 'two-sum',
      title: 'Two Sum',
      tests: {
        params: [
          { name: 'nums', type: 'int[]' },
          { name: 'target', type: 'int' },
        ],
        returns: 'int[]',
        sampleInput: '[[2,7,11,15],9]',
        sampleCount: 2,
        hasHiddenTests: true,
      },
    })
    expect(res.json.data.starterFiles.python[0].path).toBe('solution.py')
    const text = JSON.stringify(res.json)
    expect(text).not.toContain('secret guide')
    expect(text).not.toContain('"expected"')
    expect(text).not.toContain('"hidden":[')
  })

  it('returns null for an interview without a problem', async () => {
    const id = await createInterview({ problemSource: 'ai_generated' }, null)
    const res = await call('GET', `/api/v1/interviews/${id}/problem`)
    expect(res.json.data).toBeNull()
  })

  it('answers 404 for an unknown interview', async () => {
    const res = await call('GET', '/api/v1/interviews/00000000-0000-4000-8000-000000000000/problem')
    expect(res.status).toBe(404)
  })
})

describe('curated problem selection', () => {
  async function create(body: Record<string, unknown>) {
    const res = await call('POST', '/api/v1/interviews', { roundType: 'dsa', ...body })
    expect(res.status).toBe(201)
    return res.json.data.problemId as string | null
  }

  it('gives a DSA round on the curated bank a problem from it', async () => {
    expect(await create({})).toBe('p-two-sum')
  })

  it('leaves the choice to the interviewer for other sources', async () => {
    expect(await create({ config: { problemSource: 'ai_generated' } })).toBeNull()
    expect(await create({ customPrompt: 'Reverse a linked list.' })).toBeNull()
  })

  it('keeps a problem the caller named', async () => {
    expect(await create({ problemId: 'p-two-sum' })).toBe('p-two-sum')
  })
})
