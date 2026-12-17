import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_HLD_PROBLEMS_DIR } from '../../config/default'
import { createLogger } from '../../src/logger'
import { seedHldProblemBank } from '../../src/rounds/hldProblemBank'
import { interviewInput } from '../db/helpers'
import { startTestBackend, type TestBackend } from '../support/testBackend'

let t: TestBackend

beforeEach(async () => {
  t = await startTestBackend()
})
afterEach(async () => {
  await t.close()
})

async function call(method: string, p: string, body?: unknown) {
  const res = await fetch(`${t.url}${p}`, {
    method,
    headers: body !== undefined ? { 'content-type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  return res
}

describe('creating a system design interview', () => {
  it('picks a prompt from the bank for the requested domain', async () => {
    seedHldProblemBank(t.repos, DEFAULT_HLD_PROBLEMS_DIR, createLogger('silent'))
    const res = await call('POST', '/api/v1/interviews', {
      roundType: 'hld',
      config: { domainCategory: 'ai_ml_systems', targetLevel: 'l5_senior' },
    })
    expect(res.status).toBe(201)
    const { data } = (await res.json()) as { data: { problemId: string | null } }
    const problem = data.problemId ? t.repos.problems.getById(data.problemId) : undefined
    expect(problem?.roundType).toBe('hld')
    expect(problem?.topics[0]).toBe('ai_ml_systems')
  })

  it('leaves the choice to the interviewer when the bank is empty or a prompt was pasted', async () => {
    const empty = await call('POST', '/api/v1/interviews', { roundType: 'hld' })
    expect(((await empty.json()) as { data: { problemId: unknown } }).data.problemId).toBeNull()

    seedHldProblemBank(t.repos, DEFAULT_HLD_PROBLEMS_DIR, createLogger('silent'))
    const pasted = await call('POST', '/api/v1/interviews', {
      roundType: 'hld',
      customPrompt: 'Design a parking garage system',
    })
    expect(((await pasted.json()) as { data: { problemId: unknown } }).data.problemId).toBeNull()
  })

  it('shows the candidate the statement and never the interviewer guide', async () => {
    seedHldProblemBank(t.repos, DEFAULT_HLD_PROBLEMS_DIR, createLogger('silent'))
    const created = await call('POST', '/api/v1/interviews', {
      roundType: 'hld',
      problemId: 'hld-url-shortener',
    })
    const { data } = (await created.json()) as { data: { id: string } }
    const res = await call('GET', `/api/v1/interviews/${data.id}/problem`)
    expect(res.status).toBe(200)
    const text = await res.text()
    expect(text).toContain('Design a URL shortener')
    expect(text).not.toContain('Numbers to give when asked')
    expect(text).not.toContain('interviewerGuide')
  })
})

describe('whiteboard pictures in the replay', () => {
  const PNG = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(40, 9),
  ])

  function interviewWithPicture(): { id: string; snapshotId: string; bareId: string } {
    const row = t.repos.interviews.create(interviewInput({ roundType: 'hld' }))
    const { contextDir } = t.interviewFs.ensure(row.id)
    mkdirSync(contextDir, { recursive: true })
    writeFileSync(path.join(contextDir, 'whiteboard-v3.png'), PNG)
    const withPicture = t.repos.snapshots.create({
      interviewId: row.id,
      files: {},
      activeFilePath: null,
      cursorLine: null,
      umlMermaid: null,
      whiteboardElements: [{ id: 'a' }],
      whiteboardSceneVersion: 3,
      whiteboardTopologyText: null,
      whiteboardImageRelpath: '.context/whiteboard-v3.png',
      notes: {},
      latestExecutionId: null,
    })
    const bare = t.repos.snapshots.create({
      interviewId: row.id,
      files: {},
      activeFilePath: null,
      cursorLine: null,
      umlMermaid: null,
      whiteboardElements: null,
      whiteboardSceneVersion: null,
      whiteboardTopologyText: null,
      whiteboardImageRelpath: null,
      notes: {},
      latestExecutionId: null,
    })
    return { id: row.id, snapshotId: withPicture.id, bareId: bare.id }
  }

  it('says which snapshots have a picture', async () => {
    const { id } = interviewWithPicture()
    const res = await call('GET', `/api/v1/interviews/${id}/replay`)
    const { data } = (await res.json()) as { data: { snapshots: { whiteboardImage: boolean }[] } }
    expect(data.snapshots.map((s) => s.whiteboardImage)).toEqual([true, false])
  })

  it('serves a stored picture as a PNG', async () => {
    const { id, snapshotId } = interviewWithPicture()
    const res = await call('GET', `/api/v1/interviews/${id}/snapshots/${snapshotId}/whiteboard.png`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/png')
    expect(Buffer.from(await res.arrayBuffer()).equals(PNG)).toBe(true)
  })

  it('answers 404 for a snapshot without a picture, a missing file, or another interview', async () => {
    const { id, snapshotId, bareId } = interviewWithPicture()
    const url = (interview: string, snapshot: string) =>
      `/api/v1/interviews/${interview}/snapshots/${snapshot}/whiteboard.png`
    expect((await call('GET', url(id, bareId))).status).toBe(404)
    expect((await call('GET', url(id, 'no-such-snapshot'))).status).toBe(404)

    const other = t.repos.interviews.create(interviewInput({ roundType: 'hld' }))
    expect((await call('GET', url(other.id, snapshotId))).status).toBe(404)

    t.interviewFs.remove(id)
    expect((await call('GET', url(id, snapshotId))).status).toBe(404)
  })

  it('rejects an interview id that is not one', async () => {
    const res = await call('GET', '/api/v1/interviews/not-an-id/snapshots/x/whiteboard.png')
    expect(res.status).toBe(400)
  })
})
