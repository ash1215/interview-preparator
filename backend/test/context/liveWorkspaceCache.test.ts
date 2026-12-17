import { beforeEach, describe, expect, it } from 'vitest'
import { emptyWorkspaceState, type ExecutionResult, type WorkspaceState } from '@ip/shared'
import { LiveWorkspaceCache } from '../../src/context/liveWorkspaceCache'
import { redactForClient } from '../../src/context/snapshotMapper'
import { WorkspacePatchError } from '../../src/context/workspaceMerge'
import { createTestDb, seedInterview, type TestDb } from '../db/helpers'

const STARTER: WorkspaceState = {
  ...emptyWorkspaceState(),
  files: { 'solution.py': { language: 'python', content: '# start\n' } },
  activeFilePath: 'solution.py',
}

let db: TestDb
let interviewId: string
let cache: LiveWorkspaceCache

const makeCache = () =>
  new LiveWorkspaceCache({ repos: db.repos, initialState: () => structuredClone(STARTER) })

beforeEach(() => {
  db = createTestDb()
  interviewId = seedInterview(db).id
  cache = makeCache()
})

function execution(overrides: Partial<ExecutionResult> = {}): ExecutionResult {
  return {
    id: 'run-1',
    runKind: 'sample_tests',
    runnerId: 'fake',
    language: 'python',
    verdict: 'Wrong Answer',
    stdout: 'out',
    stderr: '',
    durationMs: 8,
    createdAt: 5,
    ...overrides,
  }
}

describe('LiveWorkspaceCache', () => {
  it('starts from the round workspace when there is no snapshot', () => {
    expect(cache.get(interviewId)).toEqual(STARTER)
  })

  it('applies patches in memory without touching the database', () => {
    cache.applyPatch(interviewId, {
      files: { 'solution.py': { language: 'python', content: 'x' } },
    })
    expect(cache.get(interviewId).revision).toBe(1)
    expect(db.repos.snapshots.listByInterview(interviewId)).toHaveLength(0)
  })

  it('leaves the state alone when a patch is refused', () => {
    expect(() => cache.applyPatch(interviewId, { activeFilePath: 'missing.py' })).toThrow(
      WorkspacePatchError,
    )
    expect(cache.get(interviewId)).toEqual(STARTER)
  })

  it('stores one snapshot per revision, and reuses it on an unchanged workspace', () => {
    const first = cache.persistSnapshot(interviewId)
    expect(first.revision).toBe(0)
    expect(cache.persistSnapshot(interviewId).id).toBe(first.id)

    cache.applyPatch(interviewId, {
      files: { 'solution.py': { language: 'python', content: 'y' } },
    })
    const second = cache.persistSnapshot(interviewId)
    expect(second.revision).toBe(1)
    expect(second.id).not.toBe(first.id)
    expect(db.repos.snapshots.listByInterview(interviewId)).toHaveLength(2)
  })

  it('restores the latest snapshot after a restart (a new cache instance)', () => {
    cache.applyPatch(interviewId, {
      files: { 'solution.py': { language: 'python', content: 'kept' } },
      notes: { api: 'GET /x' },
      cursorLine: 4,
    })
    cache.persistSnapshot(interviewId)

    const afterRestart = makeCache().get(interviewId)
    expect(afterRestart.revision).toBe(1)
    expect(afterRestart.files['solution.py']?.content).toBe('kept')
    expect(afterRestart.notes).toEqual({ api: 'GET /x' })
    expect(afterRestart.cursorLine).toBe(4)
  })

  it('continues the revision numbering after a restart', () => {
    cache.applyPatch(interviewId, { cursorLine: 1 })
    cache.persistSnapshot(interviewId)
    const restarted = makeCache()
    expect(restarted.applyPatch(interviewId, { cursorLine: 2 }).state.revision).toBe(2)
  })

  describe('execution results', () => {
    it('records a run as a new revision, once', () => {
      cache.setLatestExecution(interviewId, execution())
      expect(cache.get(interviewId).revision).toBe(1)
      cache.setLatestExecution(interviewId, execution())
      expect(cache.get(interviewId).revision).toBe(1)
    })

    it('links a stored run to the snapshot and restores it', () => {
      db.repos.executions.create({
        id: 'run-1',
        interviewId,
        runKind: 'sample_tests',
        runnerId: 'fake',
        language: 'python',
        verdict: 'Wrong Answer',
        stdout: 'out',
        stderr: '',
        durationMs: 8,
      })
      cache.setLatestExecution(interviewId, execution())
      const row = cache.persistSnapshot(interviewId)
      expect(row.latestExecutionId).toBe('run-1')
      expect(makeCache().get(interviewId).latestExecution).toMatchObject({
        id: 'run-1',
        verdict: 'Wrong Answer',
        stdout: 'out',
      })
    })

    it('does not link a run that was never stored (the reference is a foreign key)', () => {
      cache.setLatestExecution(interviewId, execution({ id: 'never-stored' }))
      expect(cache.persistSnapshot(interviewId).latestExecutionId).toBeNull()
    })
  })

  it('forgets an interview so the next read reloads it', () => {
    cache.applyPatch(interviewId, { cursorLine: 3 })
    cache.forget(interviewId)
    expect(cache.get(interviewId).cursorLine).toBeNull()
  })
})

describe('redactForClient', () => {
  it('removes expected and actual values from hidden test cases only', () => {
    const state: WorkspaceState = {
      ...emptyWorkspaceState(),
      latestExecution: execution({
        testResults: [
          { name: 'sample 1', passed: false, hidden: false, expected: '1', actual: '2' },
          { name: 'hidden 1', passed: false, hidden: true, expected: 'secret', actual: 'wrong' },
        ],
      }),
    }
    const redacted = redactForClient(state)
    expect(redacted.latestExecution?.testResults).toEqual([
      { name: 'sample 1', passed: false, hidden: false, expected: '1', actual: '2' },
      { name: 'hidden 1', passed: false, hidden: true },
    ])
    // The live state keeps the values for the interviewer.
    expect(state.latestExecution?.testResults?.[1]?.expected).toBe('secret')
  })

  it('returns the same object when there is nothing to hide', () => {
    const state = emptyWorkspaceState()
    expect(redactForClient(state)).toBe(state)
  })
})
