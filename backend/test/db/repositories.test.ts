import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { InterviewScorecard } from '@ip/shared'
import { toInterviewDto, toProblemDto, toTurnDto } from '../../src/db/mappers'
import { createTestDb, interviewInput, seedInterview, type TestDb } from './helpers'

let t: TestDb

beforeEach(() => {
  t = createTestDb()
})
afterEach(() => {
  t.handle.close()
})

function seedTurn(interviewId: string, overrides = {}) {
  return t.repos.turns.append({
    interviewId,
    role: 'candidate',
    inputMode: 'text',
    contentText: 'hello',
    ...overrides,
  })
}

describe('interviewRepo', () => {
  it('creates with generated id, createdAt and defaults, and round-trips JSON columns', () => {
    const row = seedInterview(t)
    expect(row.id).toBe('id-1')
    expect(row.createdAt).toBe(1_000)
    expect(row.twistInjected).toBe(false)
    expect(row.elapsedActiveMs).toBe(0)
    expect(row.completedAt).toBeNull()
    expect(row.config).toMatchObject({ language: 'python', durationMinutes: 45 })
    expect(row.voiceConfig.vadSilenceMs).toBe(1350)
    expect(t.repos.interviews.getById(row.id)).toEqual(row)
  })

  it('returns undefined for a missing id', () => {
    expect(t.repos.interviews.getById('nope')).toBeUndefined()
    expect(t.repos.interviews.update('nope', { status: 'paused' })).toBeUndefined()
    expect(t.repos.interviews.delete('nope')).toBe(false)
  })

  it('updates fields and treats an empty patch as a read', () => {
    const row = seedInterview(t)
    const updated = t.repos.interviews.update(row.id, {
      status: 'completed',
      completedAt: 5_000,
      twistInjected: true,
      elapsedActiveMs: 90_000,
    })
    expect(updated).toMatchObject({ status: 'completed', completedAt: 5_000, twistInjected: true })
    expect(t.repos.interviews.update(row.id, {})).toEqual(updated)
  })

  it('lists newest first, with filters and paging', () => {
    t.setNow(1_000)
    const a = seedInterview(t, { roundType: 'dsa', status: 'completed' })
    t.setNow(2_000)
    const b = seedInterview(t, { roundType: 'lld', status: 'active' })
    t.setNow(3_000)
    const c = seedInterview(t, { roundType: 'dsa', status: 'active' })

    expect(t.repos.interviews.list().map((r) => r.id)).toEqual([c.id, b.id, a.id])
    expect(t.repos.interviews.list({ status: 'active' }).map((r) => r.id)).toEqual([c.id, b.id])
    expect(
      t.repos.interviews.list({ roundType: 'dsa', status: 'active' }).map((r) => r.id),
    ).toEqual([c.id])
    expect(t.repos.interviews.list({ limit: 1, offset: 1 }).map((r) => r.id)).toEqual([b.id])
  })

  it('rejects an invalid status and an unknown problem reference', () => {
    expect(() => seedInterview(t, { status: 'bogus' as never })).toThrow(/CHECK/)
    expect(() => seedInterview(t, { problemId: 'missing' })).toThrow(/FOREIGN KEY/)
  })

  it('maps to a DTO without the provider session id', () => {
    const dto = toInterviewDto(seedInterview(t, { aiModel: 'sonnet' }))
    expect(dto).not.toHaveProperty('providerSessionId')
    expect(dto).toMatchObject({ roundType: 'dsa', aiModel: 'sonnet', voice: { mode: 'ptt' } })
  })
})

describe('turnRepo', () => {
  it('assigns consecutive indexes per interview starting at 0', () => {
    const a = seedInterview(t)
    const b = seedInterview(t)
    expect(seedTurn(a.id, { role: 'interviewer' }).turnIndex).toBe(0)
    expect(seedTurn(a.id).turnIndex).toBe(1)
    expect(seedTurn(b.id).turnIndex).toBe(0)
    expect(seedTurn(a.id).turnIndex).toBe(2)
    expect(t.repos.turns.lastIndex(a.id)).toBe(2)
    expect(t.repos.turns.lastIndex('none')).toBe(-1)
  })

  it('enforces UNIQUE(interview_id, turn_index)', () => {
    const a = seedInterview(t)
    seedTurn(a.id, { turnIndex: 0 })
    expect(() => seedTurn(a.id, { turnIndex: 0 })).toThrow(/UNIQUE/)
    // The failed insert must not burn the next index.
    expect(seedTurn(a.id).turnIndex).toBe(1)
  })

  it('lists in order and supports reconnect catch-up with afterIndex', () => {
    const a = seedInterview(t)
    for (let i = 0; i < 4; i++) seedTurn(a.id, { contentText: `m${i}` })
    expect(t.repos.turns.listByInterview(a.id).map((r) => r.contentText)).toEqual([
      'm0',
      'm1',
      'm2',
      'm3',
    ])
    expect(t.repos.turns.listByInterview(a.id, { afterIndex: 1 }).map((r) => r.turnIndex)).toEqual([
      2, 3,
    ])
    expect(t.repos.turns.listByInterview(a.id, { afterIndex: 3 })).toEqual([])
  })

  it('updates content, interrupted flag and metrics', () => {
    const a = seedInterview(t)
    const turn = seedTurn(a.id, { role: 'interviewer' })
    const updated = t.repos.turns.update(turn.id, {
      contentText: 'partial reply',
      interrupted: true,
      metrics: { ttftMs: 812, totalMs: 4000 },
    })
    expect(updated).toMatchObject({ interrupted: true, metrics: { ttftMs: 812, totalMs: 4000 } })
    expect(t.repos.turns.update('nope', { interrupted: true })).toBeUndefined()
  })

  it('rejects an unknown interview and a bad role', () => {
    expect(() => seedTurn('missing')).toThrow(/FOREIGN KEY/)
    const a = seedInterview(t)
    expect(() => seedTurn(a.id, { role: 'robot' })).toThrow(/CHECK/)
  })

  it('maps to a DTO without the debug prompt', () => {
    const a = seedInterview(t)
    const turn = seedTurn(a.id, { assembledPromptDebug: 'SECRET GUIDE TEXT' })
    const dto = toTurnDto(turn)
    expect(dto).not.toHaveProperty('assembledPromptDebug')
    expect(JSON.stringify(dto)).not.toContain('SECRET GUIDE TEXT')
    expect(dto.metrics).toBeNull()
  })
})

describe('snapshotRepo', () => {
  const files = { 'solution.py': { language: 'python', content: 'print(1)' } }

  it('assigns monotonically increasing revisions per interview', () => {
    const a = seedInterview(t)
    const b = seedInterview(t)
    expect(t.repos.snapshots.create({ interviewId: a.id, files }).revision).toBe(1)
    expect(t.repos.snapshots.create({ interviewId: a.id, files }).revision).toBe(2)
    expect(t.repos.snapshots.create({ interviewId: b.id, files }).revision).toBe(1)
    expect(t.repos.snapshots.getLatest(a.id)?.revision).toBe(2)
    expect(t.repos.snapshots.listByInterview(a.id).map((s) => s.revision)).toEqual([1, 2])
  })

  it('enforces UNIQUE(interview_id, revision)', () => {
    const a = seedInterview(t)
    t.repos.snapshots.create({ interviewId: a.id, files, revision: 7 })
    expect(() => t.repos.snapshots.create({ interviewId: a.id, files, revision: 7 })).toThrow(
      /UNIQUE/,
    )
  })

  it('round-trips workspace JSON and looks up by revision', () => {
    const a = seedInterview(t)
    const snap = t.repos.snapshots.create({
      interviewId: a.id,
      files,
      activeFilePath: 'solution.py',
      cursorLine: 4,
      whiteboardElements: [{ id: 'e1', type: 'rectangle' }],
      whiteboardTopologyText: 'Client -> API',
      notes: { requirements: '10M DAU' },
    })
    expect(t.repos.snapshots.getByRevision(a.id, 1)).toEqual(snap)
    expect(t.repos.snapshots.getById(snap.id)?.files).toEqual(files)
    expect(snap.whiteboardElements).toEqual([{ id: 'e1', type: 'rectangle' }])
    expect(t.repos.snapshots.getByRevision(a.id, 99)).toBeUndefined()
    expect(t.repos.snapshots.getLatest('none')).toBeUndefined()
  })

  it('links a turn to a snapshot and nulls the link if the snapshot goes away', () => {
    const a = seedInterview(t)
    const snap = t.repos.snapshots.create({ interviewId: a.id, files })
    const turn = seedTurn(a.id, { snapshotId: snap.id })
    expect(turn.snapshotId).toBe(snap.id)
    t.handle.sqlite.prepare('DELETE FROM workspace_snapshots WHERE id = ?').run(snap.id)
    expect(t.repos.turns.getById(turn.id)?.snapshotId).toBeNull()
  })
})

describe('executionRepo', () => {
  const run = (interviewId: string) => ({
    interviewId,
    runKind: 'sample_tests' as const,
    runnerId: 'piston-docker',
    language: 'python',
    verdict: 'Wrong Answer',
    stdout: 'out',
    stderr: '',
    testResults: [{ name: 'case 1', passed: false, hidden: false, expected: '2', actual: '3' }],
    durationMs: 120,
  })

  it('stores results and returns newest first', () => {
    const a = seedInterview(t)
    t.setNow(10)
    const first = t.repos.executions.create(run(a.id))
    t.setNow(20)
    const second = t.repos.executions.create({ ...run(a.id), verdict: 'Accepted' })
    expect(t.repos.executions.listByInterview(a.id).map((r) => r.id)).toEqual([second.id, first.id])
    expect(t.repos.executions.getLatest(a.id)?.verdict).toBe('Accepted')
    expect(t.repos.executions.getById(first.id)?.testResults).toEqual(run(a.id).testResults)
    expect(t.repos.executions.getLatest('none')).toBeUndefined()
  })

  it('rejects an invalid run kind and negative duration', () => {
    const a = seedInterview(t)
    expect(() => t.repos.executions.create({ ...run(a.id), runKind: 'x' as never })).toThrow(
      /CHECK/,
    )
    expect(() => t.repos.executions.create({ ...run(a.id), durationMs: -1 })).toThrow(/CHECK/)
  })

  it('keeps a snapshot but clears its execution link when the run is deleted', () => {
    const a = seedInterview(t)
    const exec = t.repos.executions.create(run(a.id))
    const snap = t.repos.snapshots.create({
      interviewId: a.id,
      files: {},
      latestExecutionId: exec.id,
    })
    t.handle.sqlite.prepare('DELETE FROM execution_runs WHERE id = ?').run(exec.id)
    expect(t.repos.snapshots.getById(snap.id)?.latestExecutionId).toBeNull()
  })
})

describe('evaluationRepo', () => {
  const scorecard: InterviewScorecard = {
    hireSignal: 'lean_hire',
    overallScore: 70,
    executiveSummary: 'ok',
    dimensions: [
      { id: 'communication', label: 'Communication', score: 4, rationale: 'clear', evidence: [] },
    ],
    strengths: ['clear'],
    improvements: [{ title: 'Edge cases', detail: 'empty input' }],
    timeline: [{ turnIndex: 2, label: 'approach found', sentiment: 'positive' }],
    referenceSolutionMarkdown: 'ref',
  }

  it('upserts one evaluation per interview', () => {
    const a = seedInterview(t)
    const first = t.repos.evaluations.upsert(a.id, scorecard)
    expect(first).toMatchObject({ hireSignal: 'lean_hire', overallScore: 70 })
    t.setNow(9_000)
    const second = t.repos.evaluations.upsert(a.id, {
      ...scorecard,
      overallScore: 85,
      hireSignal: 'hire',
    })
    expect(second).toMatchObject({ overallScore: 85, hireSignal: 'hire', createdAt: 9_000 })
    expect(t.handle.sqlite.prepare('SELECT count(*) AS n FROM evaluations').get()).toEqual({ n: 1 })
  })

  it('round-trips the scorecard shape', async () => {
    const { evaluationRowToScorecard } = await import('../../src/db/repositories')
    const a = seedInterview(t)
    const row = t.repos.evaluations.upsert(a.id, scorecard)
    expect(evaluationRowToScorecard(row)).toEqual(scorecard)
  })

  it('rejects an out-of-range score and an unknown interview', () => {
    const a = seedInterview(t)
    expect(() => t.repos.evaluations.upsert(a.id, { ...scorecard, overallScore: 101 })).toThrow(
      /CHECK/,
    )
    expect(() => t.repos.evaluations.upsert('missing', scorecard)).toThrow(/FOREIGN KEY/)
  })

  it('deletes', () => {
    const a = seedInterview(t)
    t.repos.evaluations.upsert(a.id, scorecard)
    expect(t.repos.evaluations.delete(a.id)).toBe(true)
    expect(t.repos.evaluations.get(a.id)).toBeUndefined()
  })
})

describe('problemRepo', () => {
  const problem = (n: number, overrides = {}) => ({
    id: `p${n}`,
    roundType: 'dsa',
    slug: `two-sum-${n}`,
    title: `Two Sum ${n}`,
    difficulty: 'easy' as const,
    topics: ['arrays'],
    promptMarkdown: 'Find two numbers.',
    starterFiles: {
      python: [{ path: 'solution.py', language: 'python', content: 'def f(): ...' }],
    },
    testHarness: { hidden: [[1, 2]] },
    interviewerGuideMd: 'Expect hash map; twist: streaming input.',
    ...overrides,
  })

  it('upserts idempotently by id', () => {
    t.repos.problems.upsert(problem(1))
    const again = t.repos.problems.upsert(problem(1, { title: 'Renamed' }))
    expect(again.title).toBe('Renamed')
    expect(t.repos.problems.count()).toBe(1)
  })

  it('enforces unique slugs', () => {
    t.repos.problems.upsert(problem(1))
    expect(() => t.repos.problems.upsert(problem(2, { slug: 'two-sum-1' }))).toThrow(/UNIQUE/)
  })

  it('filters by round type and difficulty and looks up by slug', () => {
    t.repos.problems.upsert(problem(1))
    t.repos.problems.upsert(problem(2, { difficulty: 'hard' }))
    t.repos.problems.upsert(problem(3, { roundType: 'lld' }))
    expect(t.repos.problems.list({ roundType: 'dsa' }).map((p) => p.id)).toEqual(['p1', 'p2'])
    expect(
      t.repos.problems.list({ roundType: 'dsa', difficulty: 'hard' }).map((p) => p.id),
    ).toEqual(['p2'])
    expect(t.repos.problems.getBySlug('two-sum-3')?.id).toBe('p3')
  })

  it('never exposes the interviewer guide or hidden cases through the DTO', () => {
    const row = t.repos.problems.upsert(problem(1))
    const dto = toProblemDto(row)
    expect(JSON.stringify(dto)).not.toMatch(/streaming input|hidden/)
    expect(dto.starterFiles.python?.[0]?.path).toBe('solution.py')
  })

  it('rejects an invalid difficulty', () => {
    expect(() => t.repos.problems.upsert(problem(1, { difficulty: 'brutal' }))).toThrow(/CHECK/)
  })

  it('lets an interview reference a problem, and blocks deleting it while referenced', () => {
    t.repos.problems.upsert(problem(1))
    seedInterview(t, { problemId: 'p1' })
    expect(() => t.handle.sqlite.prepare('DELETE FROM problems WHERE id = ?').run('p1')).toThrow(
      /FOREIGN KEY/,
    )
  })
})

describe('settingsRepo', () => {
  it('starts empty, replaces, and merges', () => {
    expect(t.repos.settings.get()).toEqual({})
    expect(t.repos.settings.set({ defaultProvider: 'claude-cli' })).toEqual({
      defaultProvider: 'claude-cli',
    })
    expect(t.repos.settings.patch({ voiceId: 'af_heart' })).toEqual({
      defaultProvider: 'claude-cli',
      voiceId: 'af_heart',
    })
    expect(t.repos.settings.patch({ defaultProvider: undefined })).toEqual({ voiceId: 'af_heart' })
    expect(t.handle.sqlite.prepare('SELECT count(*) AS n FROM app_settings').get()).toEqual({
      n: 1,
    })
  })
})

describe('cascade delete', () => {
  it('removes turns, snapshots, executions and the evaluation with the interview', () => {
    const a = seedInterview(t)
    const keep = seedInterview(t)
    const exec = t.repos.executions.create({
      interviewId: a.id,
      runKind: 'custom_stdin',
      runnerId: 'piston-docker',
      language: 'python',
      verdict: 'ok',
      stdout: '',
      stderr: '',
      durationMs: 1,
    })
    const snap = t.repos.snapshots.create({
      interviewId: a.id,
      files: {},
      latestExecutionId: exec.id,
    })
    seedTurn(a.id, { snapshotId: snap.id })
    seedTurn(keep.id)
    t.repos.evaluations.upsert(a.id, {
      hireSignal: 'hire',
      overallScore: 80,
      executiveSummary: 's',
      dimensions: [{ id: 'd', label: 'D', score: 3, rationale: '', evidence: [] }],
      strengths: [],
      improvements: [],
      timeline: [],
      referenceSolutionMarkdown: '',
    })

    expect(t.repos.interviews.delete(a.id)).toBe(true)

    const count = (table: string) =>
      (
        t.handle.sqlite
          .prepare(`SELECT count(*) AS n FROM ${table} WHERE interview_id = ?`)
          .get(a.id) as { n: number }
      ).n
    expect(['turns', 'workspace_snapshots', 'execution_runs', 'evaluations'].map(count)).toEqual([
      0, 0, 0, 0,
    ])
    expect(t.repos.turns.listByInterview(keep.id)).toHaveLength(1)
    expect(t.repos.interviews.getById(keep.id)).toBeDefined()
  })

  it('uses defaults when interviewInput is spread without overrides', () => {
    expect(interviewInput().status).toBe('active')
  })
})
