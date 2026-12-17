// Ending an interview, the scorecard that follows, replay and history (PLAN P7.2, P7.4–P7.6).
import { afterEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { parseRoundConfig, type InterviewScorecard } from '@ip/shared'
import { interviews } from '../../src/db/schema'
import { PHASE_TICK_MS } from '../../src/orchestrator/interviewCoordinator'
import { interviewInput } from '../db/helpers'
import { makeScorecard } from '../support/scorecards'
import { FakeClock, ManualScheduler } from '../support/manualScheduler'
import { startTestBackend, type TestBackend, type TestBackendOptions } from '../support/testBackend'
import { WsClient, closeAllClients, waitFor } from '../support/wsClient'

let t: TestBackend

afterEach(async () => {
  closeAllClients()
  await t?.close()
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

/** An interview with a short conversation and one stored code state, like one after a few turns. */
async function interviewWithConversation(code = 'print(1)\n'): Promise<string> {
  const created = await call('POST', '/api/v1/interviews', {
    roundType: 'dsa',
    config: { language: 'python' },
  })
  expect(created.status).toBe(201)
  const id = created.json.data.id as string
  const snapshot = t.repos.snapshots.create({
    interviewId: id,
    files: { 'solution.py': { language: 'python', content: code } },
    activeFilePath: 'solution.py',
    cursorLine: 1,
    umlMermaid: null,
    whiteboardElements: null,
    whiteboardSceneVersion: null,
    whiteboardTopologyText: null,
    whiteboardImageRelpath: null,
    notes: null,
    latestExecutionId: null,
  })
  t.repos.turns.append({
    interviewId: id,
    role: 'interviewer',
    inputMode: 'text',
    contentText: 'Welcome.',
    interrupted: false,
    metrics: null,
  })
  t.repos.turns.append({
    interviewId: id,
    role: 'candidate',
    inputMode: 'text',
    contentText: 'Let me think about duplicates.',
    snapshotId: snapshot.id,
    interrupted: false,
    metrics: null,
  })
  return id
}

describe('POST /interviews/:id/end', () => {
  it('ends the interview, makes the scorecard in the background and reports it', async () => {
    t = await startTestBackend({ structuredReply: makeScorecard() })
    const id = await interviewWithConversation()

    const res = await call('POST', `/api/v1/interviews/${id}/end`, {})
    expect(res.status).toBe(202)
    expect(res.json.data.interview.status).toBe('evaluating')
    expect(res.json.data.evaluationState).toEqual({ state: 'running' })

    await t.backend.orchestrator.whenEvaluated(id)
    const detail = await call('GET', `/api/v1/interviews/${id}`)
    expect(detail.json.data.interview.status).toBe('completed')
    expect(detail.json.data.interview.completedAt).toEqual(expect.any(Number))
    expect(detail.json.data.evaluationState).toEqual({ state: 'ready' })
    expect(detail.json.data.evaluation).toMatchObject({
      hireSignal: 'lean_hire',
      overallScore: 62,
    })
    expect(detail.json.data.evaluation.dimensions).toHaveLength(5)
    // The provider's process is released once the scorecard is stored.
    expect(t.claude.disposed).toContain(id)
  })

  it('is idempotent: a second request neither starts another evaluation nor fails', async () => {
    t = await startTestBackend({ structuredReply: makeScorecard() })
    const id = await interviewWithConversation()

    // Both calls happen before the evaluation can finish, so the second finds it running.
    const first = t.backend.orchestrator.endInterview(id)
    const second = t.backend.orchestrator.endInterview(id)
    expect(first.evaluation).toEqual({ state: 'running' })
    expect(second).toEqual({ status: 'evaluating', evaluation: { state: 'running' } })
    await t.backend.orchestrator.whenEvaluated(id)

    const again = await call('POST', `/api/v1/interviews/${id}/end`, {})
    expect(again.status).toBe(200)
    expect(again.json.data.interview.status).toBe('completed')
    expect(again.json.data.evaluationState).toEqual({ state: 'ready' })
    expect(t.claude.structuredCalls).toHaveLength(1)
  })

  it('abandons an interview the candidate never spoke in, without asking the AI', async () => {
    t = await startTestBackend({ structuredReply: makeScorecard() })
    const created = await call('POST', '/api/v1/interviews', { roundType: 'dsa' })
    const id = created.json.data.id as string

    const res = await call('POST', `/api/v1/interviews/${id}/end`, {})
    expect(res.status).toBe(200)
    expect(res.json.data.interview.status).toBe('abandoned')
    expect(res.json.data.evaluationState).toEqual({ state: 'none' })
    expect(t.claude.structuredCalls).toHaveLength(0)
  })

  it('scores the final code: the patch sent with the end request is applied first', async () => {
    t = await startTestBackend({ structuredReply: makeScorecard() })
    const id = await interviewWithConversation('print(1)\n')

    const res = await call('POST', `/api/v1/interviews/${id}/end`, {
      patch: { files: { 'solution.py': { language: 'python', content: 'print("final")\n' } } },
    })
    expect(res.status).toBe(202)
    await t.backend.orchestrator.whenEvaluated(id)

    expect(t.claude.structuredCalls[0]?.prompt).toContain('print("final")')
    const replay = await call('GET', `/api/v1/interviews/${id}/replay`)
    const last = replay.json.data.snapshots.at(-1)
    expect(last.state.files['solution.py'].content).toBe('print("final")\n')
  })

  it('keeps a failed evaluation retryable', async () => {
    let fail = true
    t = await startTestBackend({
      structuredReply: () => (fail ? { broken: true } : makeScorecard()),
    })
    const id = await interviewWithConversation()
    const client = new WsClient(t, id)
    await client.expect('session.state')

    await call('POST', `/api/v1/interviews/${id}/end`, {})
    await t.backend.orchestrator.whenEvaluated(id)

    expect(t.claude.structuredCalls).toHaveLength(2) // the first try and the repair
    const failed = await call('GET', `/api/v1/interviews/${id}`)
    expect(failed.json.data.interview.status).toBe('evaluating')
    expect(failed.json.data.evaluationState).toMatchObject({
      state: 'failed',
      message: expect.stringContaining('unusable scorecard twice'),
    })
    expect(failed.json.data.evaluation).toBeNull()
    const error = client.received.find((m) => m.type === 'error')
    expect(error).toMatchObject({ code: 'EVALUATION_FAILED', recoverable: true })

    fail = false
    const retry = await call('POST', `/api/v1/interviews/${id}/end`, {})
    expect(retry.status).toBe(202)
    await t.backend.orchestrator.whenEvaluated(id)
    const done = await call('GET', `/api/v1/interviews/${id}`)
    expect(done.json.data.interview.status).toBe('completed')
    expect(done.json.data.evaluationState).toEqual({ state: 'ready' })
  })

  it('tells every connected tab, and stops accepting chat', async () => {
    t = await startTestBackend({ structuredReply: makeScorecard() })
    const id = await interviewWithConversation()
    const client = new WsClient(t, id)
    await client.expect('session.state')

    await call('POST', `/api/v1/interviews/${id}/end`, {})
    await t.backend.orchestrator.whenEvaluated(id)
    await waitFor(() =>
      client.received.some((m) => m.type === 'interview.status' && m.status === 'completed'),
    )
    expect(
      client.received.filter((m) => m.type === 'interview.status').map((m) => m.status),
    ).toEqual(['evaluating', 'completed'])

    client.send({ type: 'chat.send', clientTurnId: 'late', text: 'one more thing' })
    const error = await client.expect('error')
    expect(error.code).toBe('INTERVIEW_NOT_ACTIVE')
  })

  it('answers 404 for an unknown interview and 400 for a bad patch', async () => {
    t = await startTestBackend({ structuredReply: makeScorecard() })
    const unknown = await call(
      'POST',
      '/api/v1/interviews/00000000-0000-4000-8000-000000000000/end',
      {},
    )
    expect(unknown.status).toBe(404)

    const id = await interviewWithConversation()
    const bad = await call('POST', `/api/v1/interviews/${id}/end`, {
      patch: { files: { '../escape.py': { language: 'python', content: 'x' } } },
    })
    expect(bad.status).toBe(400)
    // Nothing changed: the interview is still running.
    const detail = await call('GET', `/api/v1/interviews/${id}`)
    expect(detail.json.data.interview.status).toBe('active')
  })

  it('ends a paused interview too', async () => {
    t = await startTestBackend({ structuredReply: makeScorecard() })
    const id = await interviewWithConversation()
    t.repos.interviews.update(id, { status: 'paused' })
    const res = await call('POST', `/api/v1/interviews/${id}/end`, {})
    expect(res.status).toBe(202)
    await t.backend.orchestrator.whenEvaluated(id)
  })
})

describe('time running out', () => {
  it('ends the interview by itself when the active time is used up', async () => {
    const clock = new FakeClock()
    const scheduler = new ManualScheduler()
    const options: TestBackendOptions = {
      now: clock.now,
      scheduler,
      structuredReply: makeScorecard(),
    }
    t = await startTestBackend(options)
    const id = await interviewWithConversation()
    t.repos.interviews.update(id, { elapsedActiveMs: 44 * 60_000 }) // of a 45 minute round
    const client = new WsClient(t, id)
    await client.expect('session.state')
    expect(scheduler.delays).toEqual([PHASE_TICK_MS])

    clock.advance(2 * 60_000)
    scheduler.fireNext()
    await waitFor(() => t.repos.interviews.getById(id)?.status === 'evaluating')
    await t.backend.orchestrator.whenEvaluated(id)

    expect(t.repos.interviews.getById(id)?.status).toBe('completed')
    expect(scheduler.pending).toBe(0) // the clock stopped with the interview
    expect(t.claude.structuredCalls).toHaveLength(1)
  })
})

describe('replay fidelity', () => {
  it('keeps, for every candidate turn, the exact workspace they had when they sent it', async () => {
    t = await startTestBackend({ structuredReply: makeScorecard() })
    const created = await call('POST', '/api/v1/interviews', {
      roundType: 'dsa',
      config: { language: 'python' },
    })
    const id = created.json.data.id as string
    const client = new WsClient(t, id)
    await client.until('ai.turn_complete') // the opening
    const versions = ['v1 = 1\n', 'v2 = 2\nv2b = 3\n', 'v3 = 4\n']

    for (const [i, content] of versions.entries()) {
      client.send({
        type: 'chat.send',
        clientTurnId: `c-${i}`,
        text: `step ${i}`,
        patch: { files: { 'solution.py': { language: 'python', content } } },
      })
      await client.until('ai.turn_complete')
    }
    // The candidate keeps typing after the last message; ending carries the final text.
    const finalCode = 'v3 = 4\nfinal = 5\n'
    await call('POST', `/api/v1/interviews/${id}/end`, {
      patch: { files: { 'solution.py': { language: 'python', content: finalCode } } },
    })
    await t.backend.orchestrator.whenEvaluated(id)

    const detail = await call('GET', `/api/v1/interviews/${id}`)
    const replay = await call('GET', `/api/v1/interviews/${id}/replay`)
    const byId = new Map(
      (
        replay.json.data.snapshots as {
          id: string
          state: { files: Record<string, { content: string }> }
        }[]
      ).map((s) => [s.id, s.state.files['solution.py']?.content]),
    )
    const candidateTurns = (
      detail.json.data.turns as { role: string; contentText: string; snapshotId: string | null }[]
    ).filter((turn) => turn.role === 'candidate')
    expect(candidateTurns.map((turn) => byId.get(turn.snapshotId as string))).toEqual(versions)

    const snapshots = replay.json.data.snapshots as { revision: number }[]
    const revisions = snapshots.map((s) => s.revision)
    expect(revisions).toEqual([...revisions].sort((a, b) => a - b))
    expect(byId.get(snapshots.at(-1) ? (replay.json.data.snapshots.at(-1).id as string) : '')).toBe(
      finalCode,
    )
  })
})

describe('GET /interviews/:id/replay', () => {
  it('lists every stored state, oldest first, with hidden test values removed', async () => {
    t = await startTestBackend()
    const id = await interviewWithConversation('v1\n')
    const run = t.repos.executions.create({
      interviewId: id,
      runKind: 'hidden_tests',
      runnerId: 'fake',
      language: 'python',
      verdict: 'Wrong Answer',
      stdout: '',
      stderr: '',
      compileOutput: null,
      testResults: [
        { name: 'hidden 1', passed: false, hidden: true, expected: 'SECRET', actual: 'x' },
      ],
      durationMs: 5,
    })
    t.repos.snapshots.create({
      interviewId: id,
      files: { 'solution.py': { language: 'python', content: 'v2\n' } },
      activeFilePath: 'solution.py',
      cursorLine: 1,
      umlMermaid: null,
      whiteboardElements: null,
      whiteboardSceneVersion: null,
      whiteboardTopologyText: null,
      whiteboardImageRelpath: null,
      notes: null,
      latestExecutionId: run.id,
    })

    const res = await call('GET', `/api/v1/interviews/${id}/replay`)
    expect(res.status).toBe(200)
    const snapshots = res.json.data.snapshots
    expect(snapshots.map((s: { revision: number }) => s.revision)).toEqual([1, 2])
    expect(snapshots[0].state.files['solution.py'].content).toBe('v1\n')
    expect(snapshots[1].state.latestExecution.testResults).toEqual([
      { name: 'hidden 1', passed: false, hidden: true },
    ])
    expect(JSON.stringify(res.json)).not.toContain('SECRET')
  })

  it('answers 404 for an unknown interview', async () => {
    t = await startTestBackend()
    const res = await call('GET', '/api/v1/interviews/00000000-0000-4000-8000-000000000000/replay')
    expect(res.status).toBe(404)
  })
})

describe('GET /interviews (history)', () => {
  async function evaluated(
    roundType: 'dsa' | 'hld',
    signal: InterviewScorecard['hireSignal'],
    createdAt: number,
  ): Promise<string> {
    const row = t.repos.interviews.create(
      interviewInput({
        roundType,
        status: 'completed',
        ...(roundType === 'hld' ? { config: parseRoundConfig('hld', {}) } : {}),
      }),
    )
    t.database.db.update(interviews).set({ createdAt }).where(eq(interviews.id, row.id)).run()
    t.repos.evaluations.upsert(row.id, makeScorecard({ hireSignal: signal, overallScore: 90 }))
    return row.id
  }

  it('returns the scorecard headline and filters by round type, signal and date', async () => {
    t = await startTestBackend()
    const old = await evaluated('dsa', 'no_hire', 1_000)
    const recent = await evaluated('dsa', 'hire', 5_000)
    const design = await evaluated('hld', 'hire', 9_000)
    const pending = t.repos.interviews.create(interviewInput()).id

    const all = await call('GET', '/api/v1/interviews')
    expect(all.json.data).toHaveLength(4)
    const row = all.json.data.find((r: { id: string }) => r.id === recent)
    expect(row).toMatchObject({ hireSignal: 'hire', overallScore: 90, problemTitle: null })
    expect(all.json.data.find((r: { id: string }) => r.id === pending)).toMatchObject({
      hireSignal: null,
      overallScore: null,
    })

    const ids = async (query: string) =>
      ((await call('GET', `/api/v1/interviews?${query}`)).json.data as { id: string }[])
        .map((r) => r.id)
        .sort()
    expect(await ids('hireSignal=hire')).toEqual([recent, design].sort())
    expect(await ids('hireSignal=hire&roundType=hld')).toEqual([design])
    expect(await ids('hireSignal=no_hire')).toEqual([old])
    expect(await ids('from=2000&to=9000')).toEqual([recent])
    expect(await ids('hireSignal=strong_hire')).toEqual([])
  })
})
