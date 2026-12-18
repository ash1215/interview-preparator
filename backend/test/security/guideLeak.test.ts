import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { startTestBackend, type TestBackend } from '../support/testBackend'

// The interviewer guide is the private answer key. It may only reach the AI CLI as a system prompt.
// Every read endpoint must stay free of it, for every round type that stores one.
const MARKER = 'ZX-GUIDE-MARKER-7731'

let t: TestBackend

beforeEach(async () => {
  t = await startTestBackend()
})
afterEach(async () => {
  await t.close()
})

async function get(path: string): Promise<{ status: number; body: string }> {
  const res = await fetch(`${t.url}${path}`)
  return { status: res.status, body: await res.text() }
}

describe('interviewer guide never leaves the server', () => {
  it('is absent from every read endpoint for a seeded problem and its interview', async () => {
    t.repos.problems.upsert({
      id: 'guarded',
      roundType: 'dsa',
      slug: 'guarded',
      title: 'Guarded',
      difficulty: 'easy',
      topics: ['arrays'],
      promptMarkdown: 'Public prompt only.',
      starterFiles: {},
      testHarness: null,
      interviewerGuideMd: `Expected answer. ${MARKER}`,
    })

    const created = await fetch(`${t.url}/api/v1/interviews`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ roundType: 'dsa', problemId: 'guarded' }),
    })
    expect(created.status).toBe(201)
    const id = ((await created.json()) as { data: { id: string } }).data.id

    const paths = [
      '/api/v1/interviews',
      `/api/v1/interviews?roundType=dsa`,
      `/api/v1/interviews/${id}`,
      `/api/v1/interviews/${id}/problem`,
      `/api/v1/interviews/${id}/replay`,
      '/api/v1/settings',
      '/api/v1/rounds/blueprints',
    ]
    for (const path of paths) {
      const res = await get(path)
      expect(res.status, path).toBeLessThan(500)
      expect(res.body, path).not.toContain(MARKER)
    }

    // The problem endpoint still returns the public prompt, so the check is not vacuous.
    const problem = await get(`/api/v1/interviews/${id}/problem`)
    expect(problem.body).toContain('Public prompt only.')
  })
})
