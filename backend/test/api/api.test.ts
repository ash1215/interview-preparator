import { existsSync } from 'node:fs'
import http from 'node:http'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { JSON_BODY_LIMIT } from '../../src/api/app'
import { startTestBackend, type TestBackend } from '../support/testBackend'

let t: TestBackend

beforeEach(async () => {
  t = await startTestBackend()
})
afterEach(async () => {
  await t.close()
})

async function call(method: string, path: string, body?: unknown, raw?: string) {
  const res = await fetch(`${t.url}${path}`, {
    method,
    headers: body !== undefined || raw !== undefined ? { 'content-type': 'application/json' } : {},
    body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined),
  })
  const text = await res.text()
  return { status: res.status, headers: res.headers, json: text ? JSON.parse(text) : undefined }
}

/** Raw request so the test controls the Host header (fetch does not allow overriding it). */
function rawGet(path: string, host: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port: t.port, path, method: 'GET', headers: { Host: host } },
      (res) => {
        let body = ''
        res.on('data', (chunk) => (body += chunk))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body }))
      },
    )
    req.on('error', reject)
    req.end()
  })
}

describe('health', () => {
  it('returns the bare health body without an envelope', async () => {
    const res = await call('GET', '/api/v1/health')
    expect(res.status).toBe(200)
    expect(res.json).toEqual({ status: 'ok', service: 'backend', apiVersion: 'v1' })
  })

  it('reports capabilities from the service, with the refresh flag parsed', async () => {
    const calls: { refresh?: boolean }[] = []
    await t.close()
    t = await startTestBackend({
      capabilities: () => ({
        get: async (options) => {
          calls.push({ refresh: options?.refresh })
          return {
            checkedAt: 1,
            providers: [],
            sandbox: { url: 'x', reachable: false, runtimeCount: null },
            stt: { url: 'x', reachable: false },
            tts: { engine: 'e', ready: false, path: 'p', hint: 'h' },
            vad: { engine: 'e', ready: false, path: 'p', hint: 'h' },
            endpoints: {
              bindHost: '127.0.0.1',
              backend: 'b',
              frontend: 'f',
              piston: 'p',
              stt: 's',
            },
          }
        },
      }),
    })
    const plain = await call('GET', '/api/v1/health/capabilities')
    expect(plain.status).toBe(200)
    expect(plain.json.data.endpoints.bindHost).toBe('127.0.0.1')
    await call('GET', '/api/v1/health/capabilities?refresh=true')
    const bad = await call('GET', '/api/v1/health/capabilities?refresh=maybe')
    expect(bad.status).toBe(400)
    expect(calls).toEqual([{ refresh: false }, { refresh: true }])
  })
})

describe('host guard (DNS rebinding)', () => {
  it('refuses a foreign Host header', async () => {
    const res = await rawGet('/api/v1/health', 'evil.example:5001')
    expect(res.status).toBe(403)
    expect(JSON.parse(res.body).error.code).toBe('FORBIDDEN_ORIGIN')
  })

  it('accepts the configured backend and frontend hosts, case-insensitively', async () => {
    expect((await rawGet('/api/v1/health', `127.0.0.1:${t.port}`)).status).toBe(200)
    expect((await rawGet('/api/v1/health', `LOCALHOST:${t.config.frontendPort}`)).status).toBe(200)
  })
})

describe('rounds', () => {
  it('lists blueprints with defaults and a JSON schema per round', async () => {
    const res = await call('GET', '/api/v1/rounds/blueprints')
    expect(res.status).toBe(200)
    const data = res.json.data as {
      roundType: string
      defaults: Record<string, unknown>
      configSchema: { type: string }
    }[]
    expect(data.map((b) => b.roundType)).toEqual(['dsa', 'lld', 'hld'])
    expect(data[0]?.defaults).toMatchObject({
      difficulty: 'medium',
      language: 'python',
      durationMinutes: 45,
    })
    expect(data.every((b) => b.configSchema.type === 'object')).toBe(true)
  })
})

describe('interviews', () => {
  it('creates an interview with defaults, a scratch directory and no private fields', async () => {
    const res = await call('POST', '/api/v1/interviews', { roundType: 'dsa' })
    expect(res.status).toBe(201)
    const dto = res.json.data
    expect(dto).toMatchObject({
      roundType: 'dsa',
      status: 'active',
      currentPhase: 'clarify',
      aiProviderId: 'claude-cli',
      config: { difficulty: 'medium' },
      voice: { mode: 'ptt', vadSilenceMs: 1350 },
      twistInjected: false,
    })
    expect(dto).not.toHaveProperty('providerSessionId')
    expect(existsSync(t.interviewFs.paths(dto.id).workspaceDir)).toBe(true)
    expect(existsSync(t.interviewFs.paths(dto.id).contextDir)).toBe(true)
  })

  it('uses the round-specific initial phase', async () => {
    const hld = await call('POST', '/api/v1/interviews', {
      roundType: 'hld',
      config: { targetLevel: 'l6_staff' },
    })
    expect(hld.json.data).toMatchObject({
      currentPhase: 'requirements',
      config: { targetLevel: 'l6_staff' },
    })
  })

  it('rejects invalid config with field-level details', async () => {
    const res = await call('POST', '/api/v1/interviews', {
      roundType: 'dsa',
      config: { difficulty: 'impossible' },
    })
    expect(res.status).toBe(400)
    expect(res.json.error.code).toBe('VALIDATION_ERROR')
    expect(res.json.error.details).toEqual([expect.objectContaining({ path: 'config.difficulty' })])
    expect(res.json.error.requestId).toEqual(expect.any(String))
  })

  it('rejects an unknown round type and an unknown provider', async () => {
    expect((await call('POST', '/api/v1/interviews', { roundType: 'hr' })).status).toBe(400)
    const provider = await call('POST', '/api/v1/interviews', {
      roundType: 'dsa',
      aiProviderId: 'gpt-x',
    })
    expect(provider.status).toBe(400)
    expect(provider.json.error.message).toBe('Unknown AI provider')
  })

  it('checks a referenced problem exists and matches the round', async () => {
    t.repos.problems.upsert({
      id: 'two-sum',
      roundType: 'dsa',
      slug: 'two-sum',
      title: 'Two Sum',
      difficulty: 'easy',
      topics: ['arrays'],
      promptMarkdown: '...',
      starterFiles: {},
      testHarness: null,
      interviewerGuideMd: 'secret guide',
    })
    expect(
      (await call('POST', '/api/v1/interviews', { roundType: 'dsa', problemId: 'nope' })).status,
    ).toBe(400)
    expect(
      (await call('POST', '/api/v1/interviews', { roundType: 'lld', problemId: 'two-sum' })).status,
    ).toBe(400)
    const ok = await call('POST', '/api/v1/interviews', { roundType: 'dsa', problemId: 'two-sum' })
    expect(ok.status).toBe(201)
    expect(ok.json.data.problemId).toBe('two-sum')
  })

  it('lists newest first with filters', async () => {
    await call('POST', '/api/v1/interviews', { roundType: 'dsa' })
    await call('POST', '/api/v1/interviews', { roundType: 'lld' })
    const all = await call('GET', '/api/v1/interviews')
    expect(all.json.data.map((i: { roundType: string }) => i.roundType)).toEqual(['lld', 'dsa'])
    const dsa = await call('GET', '/api/v1/interviews?roundType=dsa')
    expect(dsa.json.data).toHaveLength(1)
    expect((await call('GET', '/api/v1/interviews?status=bogus')).status).toBe(400)
  })

  it('returns one interview with its turns, and 404 for unknown ids', async () => {
    const created = await call('POST', '/api/v1/interviews', { roundType: 'dsa' })
    const id = created.json.data.id as string
    t.repos.turns.append({
      interviewId: id,
      role: 'interviewer',
      inputMode: 'system',
      contentText: 'Hi',
    })
    const res = await call('GET', `/api/v1/interviews/${id}`)
    expect(res.status).toBe(200)
    expect(res.json.data.turns).toMatchObject([
      { turnIndex: 0, contentText: 'Hi', role: 'interviewer' },
    ])
    expect(JSON.stringify(res.json)).not.toContain('assembledPromptDebug')

    const missing = await call('GET', '/api/v1/interviews/11111111-2222-4333-8444-555555555555')
    expect(missing.status).toBe(404)
    expect(missing.json.error.code).toBe('NOT_FOUND')
  })

  it('rejects a malformed id before touching the database', async () => {
    const res = await call('GET', '/api/v1/interviews/..%2F..%2Fetc')
    expect(res.status).toBe(400)
  })

  it('deletes the interview and its scratch directory', async () => {
    const created = await call('POST', '/api/v1/interviews', { roundType: 'dsa' })
    const id = created.json.data.id as string
    const root = t.interviewFs.paths(id).root
    expect(existsSync(root)).toBe(true)

    expect((await call('DELETE', `/api/v1/interviews/${id}`)).status).toBe(204)
    expect(existsSync(root)).toBe(false)
    expect((await call('GET', `/api/v1/interviews/${id}`)).status).toBe(404)
    expect((await call('DELETE', `/api/v1/interviews/${id}`)).status).toBe(404)
  })
})

describe('settings', () => {
  it('starts empty and merges patches', async () => {
    expect((await call('GET', '/api/v1/settings')).json.data).toEqual({})
    const patched = await call('PATCH', '/api/v1/settings', {
      defaultAiProviderId: 'cursor-cli',
      defaultAiModel: 'sonnet',
    })
    expect(patched.json.data).toEqual({
      defaultAiProviderId: 'cursor-cli',
      defaultAiModel: 'sonnet',
    })
    const cleared = await call('PATCH', '/api/v1/settings', { defaultAiModel: null })
    expect(cleared.json.data).toEqual({ defaultAiProviderId: 'cursor-cli' })
  })

  it('rejects unknown keys (no way to store secrets through this route)', async () => {
    const res = await call('PATCH', '/api/v1/settings', { apiKey: 'sk-secret' })
    expect(res.status).toBe(400)
    expect(JSON.stringify(res.json)).not.toContain('sk-secret')
  })

  it('rejects an unknown provider', async () => {
    expect((await call('PATCH', '/api/v1/settings', { defaultAiProviderId: 'nope' })).status).toBe(
      400,
    )
  })

  it('strips anything unexpected that is already stored', async () => {
    t.repos.settings.set({ defaultAiProviderId: 'claude-cli', apiKeys: { anthropic: 'sk-leaked' } })
    const res = await call('GET', '/api/v1/settings')
    expect(res.json.data).toEqual({ defaultAiProviderId: 'claude-cli' })
    expect(JSON.stringify(res.json)).not.toContain('sk-leaked')
  })
})

describe('errors', () => {
  it('maps malformed JSON to a validation error', async () => {
    const res = await call('POST', '/api/v1/interviews', undefined, '{"roundType": ')
    expect(res.status).toBe(400)
    expect(res.json.error).toMatchObject({
      code: 'VALIDATION_ERROR',
      message: 'Request body is not valid JSON',
    })
  })

  it('rejects oversized bodies with 413', async () => {
    const big = JSON.stringify({
      roundType: 'dsa',
      customPrompt: 'x'.repeat(Number(JSON_BODY_LIMIT.replace('kb', '')) * 1024),
    })
    const res = await call('POST', '/api/v1/interviews', undefined, big)
    expect(res.status).toBe(413)
    expect(res.json.error.code).toBe('PAYLOAD_TOO_LARGE')
  })

  it('returns a JSON 404 for unknown routes, with the request id header', async () => {
    const res = await call('GET', '/api/v1/nope')
    expect(res.status).toBe(404)
    expect(res.json.error.code).toBe('NOT_FOUND')
    expect(res.headers.get('x-request-id')).toBe(res.json.error.requestId)
  })
})
