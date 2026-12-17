import { beforeEach, describe, expect, it } from 'vitest'
import { emptyWorkspaceState } from '@ip/shared'
import { LiveWorkspaceCache } from '../../src/context/liveWorkspaceCache'
import { loadPreviousSent } from '../../src/context/sentHistory'
import { createTestDb, seedInterview, type TestDb } from '../db/helpers'

let db: TestDb
let interviewId: string
let cache: LiveWorkspaceCache

beforeEach(() => {
  db = createTestDb()
  interviewId = seedInterview(db).id
  cache = new LiveWorkspaceCache({
    repos: db.repos,
    initialState: () => emptyWorkspaceState(),
  })
})

const py = (content: string) => ({ language: 'python', content })

/** A turn that carried the workspace to the AI. Returns its index. */
function turn(role: 'candidate' | 'interviewer', withSnapshot = true): number {
  const snapshot = withSnapshot ? cache.persistSnapshot(interviewId) : null
  return db.repos.turns.append({
    interviewId,
    role,
    inputMode: 'text',
    contentText: 'x',
    snapshotId: snapshot?.id ?? null,
    interrupted: false,
  }).turnIndex
}

describe('loadPreviousSent', () => {
  it('is null before any turn carried a workspace', () => {
    expect(loadPreviousSent(db.repos, interviewId, 0)).toBeNull()
  })

  it('returns the workspace of the latest earlier turn that had one', () => {
    cache.applyPatch(interviewId, { files: { 'a.py': py('1') } })
    turn('interviewer') // opening, turn 0
    cache.applyPatch(interviewId, { files: { 'a.py': py('2') } })
    turn('candidate') // turn 1
    turn('interviewer', false) // a reply carries no snapshot, turn 2

    const previous = loadPreviousSent(db.repos, interviewId, 3)
    expect(previous?.turnIndex).toBe(1)
    expect(previous?.state.files['a.py']?.content).toBe('2')
  })

  it('ignores turns at or after the one being built', () => {
    cache.applyPatch(interviewId, { files: { 'a.py': py('1') } })
    turn('candidate')
    expect(loadPreviousSent(db.repos, interviewId, 0)).toBeNull()
  })

  it('reports since which turn each file has been identical', () => {
    cache.applyPatch(interviewId, { files: { 'a.py': py('v1'), 'b.py': py('b') } })
    turn('interviewer') // 0: a=v1 b=b
    turn('candidate') // 1: same
    cache.applyPatch(interviewId, { files: { 'a.py': py('v2') } })
    turn('candidate') // 2: a changed
    cache.applyPatch(interviewId, { cursorLine: 3 })
    turn('candidate') // 3: nothing changed in files

    const previous = loadPreviousSent(db.repos, interviewId, 4)
    expect(previous?.turnIndex).toBe(3)
    expect(previous?.sinceTurn).toEqual({ 'a.py': 2, 'b.py': 0 })
  })

  it('treats a file that was absent earlier as new since the turn it appeared', () => {
    turn('interviewer') // 0: no files
    cache.applyPatch(interviewId, { files: { 'a.py': py('x') } })
    turn('candidate') // 1
    turn('candidate') // 2
    expect(loadPreviousSent(db.repos, interviewId, 3)?.sinceTurn).toEqual({ 'a.py': 1 })
  })

  it('carries the id of the run the interviewer last saw', () => {
    db.repos.executions.create({
      id: 'run-1',
      interviewId,
      runKind: 'custom_stdin',
      runnerId: 'fake',
      language: 'python',
      verdict: 'ok',
      stdout: '',
      stderr: '',
      durationMs: 1,
    })
    cache.setLatestExecution(interviewId, {
      id: 'run-1',
      runKind: 'custom_stdin',
      runnerId: 'fake',
      language: 'python',
      verdict: 'ok',
      stdout: '',
      stderr: '',
      durationMs: 1,
      createdAt: 1,
    })
    turn('candidate')
    expect(loadPreviousSent(db.repos, interviewId, 1)?.latestExecutionId).toBe('run-1')
  })
})
