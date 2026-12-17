import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { createCapabilityService, type CapabilityConfig } from '../../src/capabilities'
import type { CommandResult } from '../../src/ai/cliRunner'
import { KOKORO_MODEL_ID, KOKORO_REQUIRED_FILES } from '../../src/voice/kokoroTts'

const emptyDir = mkdtempSync(path.join(tmpdir(), 'ip-caps-empty-'))

const config: CapabilityConfig = {
  bindHost: '127.0.0.1',
  backendOrigin: 'http://127.0.0.1:5001',
  frontendOrigin: 'http://127.0.0.1:5002',
  pistonUrl: 'http://127.0.0.1:5003',
  sttUrl: 'http://127.0.0.1:5004',
  ttsModelDir: emptyDir,
  vadModelPath: path.join(emptyDir, 'silero_vad.onnx'),
  claudeBin: 'claude',
  cursorAgentBin: 'cursor-agent',
}

const ok = (stdout: string): CommandResult => ({ exitCode: 0, stdout, stderr: '', timedOut: false })
const fail: CommandResult = { exitCode: 1, stdout: '', stderr: 'nope', timedOut: false }

/** A fake machine: which binaries exist, what they print, and which HTTP services answer. */
function fakeMachine(opts: {
  binaries?: Record<string, string>
  claudeAuth?: string
  cursorAuth?: string
  services?: Record<string, unknown>
}) {
  const calls: string[] = []
  const run = async (bin: string, args: readonly string[]) => {
    calls.push(`${bin} ${args.join(' ')}`)
    if (args[0] === '--version') return ok('2.1.119 (Claude Code)\n')
    if (bin.endsWith('claude') && args[0] === 'auth')
      return ok(opts.claudeAuth ?? '{"loggedIn": true}')
    if (bin.endsWith('cursor-agent') && args[0] === 'status')
      return ok(opts.cursorAuth ?? '{"isAuthenticated": true}')
    return fail
  }
  const resolve = async (bin: string) => (opts.binaries ?? {})[bin] ?? null
  const fetchFn = (async (url: string | URL | Request) => {
    const key = String(url)
    if (key in (opts.services ?? {})) {
      const body = (opts.services ?? {})[key]
      return new Response(JSON.stringify(body), { status: 200 })
    }
    throw new TypeError('fetch failed')
  }) as typeof fetch
  return { calls, run, resolve, fetchFn }
}

const binaries = {
  claude: '/usr/local/bin/claude',
  'cursor-agent': '/home/u/.local/bin/cursor-agent',
}
const services = {
  'http://127.0.0.1:5003/api/v2/runtimes': [{ language: 'python' }, { language: 'java' }],
  'http://127.0.0.1:5004': {},
}

describe('capabilities', () => {
  it('reports available, authenticated providers and reachable services', async () => {
    const m = fakeMachine({ binaries, services })
    const service = createCapabilityService({
      config,
      resolve: m.resolve,
      run: m.run,
      fetch: m.fetchFn,
    })
    const caps = await service.get()

    expect(caps.providers).toEqual([
      {
        id: 'claude-cli',
        label: 'Claude Code CLI',
        available: true,
        path: '/usr/local/bin/claude',
        version: '2.1.119 (Claude Code)',
        authenticated: true,
        hint: null,
      },
      {
        id: 'cursor-cli',
        label: 'Cursor Agent CLI',
        available: true,
        path: '/home/u/.local/bin/cursor-agent',
        version: '2.1.119 (Claude Code)',
        authenticated: true,
        hint: null,
      },
    ])
    expect(caps.sandbox).toEqual({ url: config.pistonUrl, reachable: true, runtimeCount: 2 })
    expect(caps.stt.reachable).toBe(true)
    expect(caps.tts.ready).toBe(false)
    expect(caps.tts.hint).toContain('scripts/setup-voice.sh')
    expect(caps.vad.ready).toBe(false)
    expect(caps.endpoints.backend).toBe('http://127.0.0.1:5001')
    expect(caps.endpoints).not.toHaveProperty('tts')
  })

  it('reports the in-process voice models ready when their files are on disk', async () => {
    const modelDir = mkdtempSync(path.join(tmpdir(), 'ip-caps-models-'))
    const root = path.join(modelDir, KOKORO_MODEL_ID)
    for (const file of KOKORO_REQUIRED_FILES) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
      writeFileSync(path.join(root, file), 'x')
    }
    const vadModelPath = path.join(modelDir, 'silero_vad.onnx')
    writeFileSync(vadModelPath, 'x')
    const m = fakeMachine({ binaries: {} })
    const caps = await createCapabilityService({
      config: { ...config, ttsModelDir: modelDir, vadModelPath },
      resolve: m.resolve,
      run: m.run,
      fetch: m.fetchFn,
    }).get()
    expect(caps.tts).toMatchObject({ ready: true, hint: null, path: root })
    expect(caps.vad).toMatchObject({ ready: true, hint: null, path: vadModelPath })
  })

  it('explains a missing binary and how to fix it', async () => {
    const m = fakeMachine({ binaries: {} })
    const caps = await createCapabilityService({
      config,
      resolve: m.resolve,
      run: m.run,
      fetch: m.fetchFn,
    }).get()
    expect(caps.providers[0]).toMatchObject({ available: false, path: null, authenticated: null })
    expect(caps.providers[0]?.hint).toContain('IP_CLAUDE_BIN')
    // The user is told the command that fixes it, per provider.
    expect(caps.providers[0]?.hint).toContain('`npm install -g @anthropic-ai/claude-code`')
    expect(caps.providers[1]?.hint).toContain('`curl https://cursor.com/install -fsS | bash`')
  })

  it('gives a login hint when the CLI is installed but signed out', async () => {
    const m = fakeMachine({
      binaries,
      claudeAuth: '{"loggedIn": false}',
      cursorAuth: '{"isAuthenticated": false}',
    })
    const caps = await createCapabilityService({
      config,
      resolve: m.resolve,
      run: m.run,
      fetch: m.fetchFn,
    }).get()
    expect(caps.providers.map((p) => [p.authenticated, p.hint])).toEqual([
      [false, 'Run `claude auth login` in a terminal, then refresh.'],
      [false, 'Run `cursor-agent login` in a terminal, then refresh.'],
    ])
  })

  it('reports auth as unknown when the auth output is not understood', async () => {
    const m = fakeMachine({ binaries, claudeAuth: 'Logged in (I think)' })
    const caps = await createCapabilityService({
      config,
      resolve: m.resolve,
      run: m.run,
      fetch: m.fetchFn,
    }).get()
    expect(caps.providers[0]).toMatchObject({ available: true, authenticated: null, hint: null })
  })

  it('treats a failing --version as unavailable', async () => {
    const m = fakeMachine({ binaries })
    const run = async (bin: string, args: readonly string[]) =>
      args[0] === '--version' ? fail : m.run(bin, args)
    const caps = await createCapabilityService({
      config,
      resolve: m.resolve,
      run,
      fetch: m.fetchFn,
    }).get()
    expect(caps.providers[0]).toMatchObject({ available: false, version: null })
    expect(caps.providers[0]?.hint).toContain('--version')
  })

  it('reports a resolver error (invalid name) as a hint, not an exception', async () => {
    const caps = await createCapabilityService({
      config: { ...config, claudeBin: 'bad name;rm' },
      resolve: async (bin) => {
        throw new Error(`"${bin}" is not a valid executable name`)
      },
      run: async () => fail,
      fetch: (async () => {
        throw new TypeError('fetch failed')
      }) as typeof fetch,
    }).get()
    expect(caps.providers[0]).toMatchObject({ available: false })
    expect(caps.providers[0]?.hint).toContain('not a valid executable name')
  })

  it('caches within the TTL, shares in-flight probes, and bypasses the cache on refresh', async () => {
    const m = fakeMachine({ binaries, services })
    let now = 1_000
    const service = createCapabilityService({
      config,
      resolve: m.resolve,
      run: m.run,
      fetch: m.fetchFn,
      now: () => now,
      ttlMs: 500,
    })

    const [a, b] = await Promise.all([service.get(), service.get()])
    expect(a).toBe(b)
    const probesAfterFirst = m.calls.length

    now += 100
    expect(await service.get()).toBe(a)
    expect(m.calls.length).toBe(probesAfterFirst)

    now += 1_000
    expect(await service.get()).not.toBe(a)
    expect(m.calls.length).toBeGreaterThan(probesAfterFirst)

    const before = m.calls.length
    await service.get({ refresh: true })
    expect(m.calls.length).toBeGreaterThan(before)
  })

  it('accepts an absolute binary path (resolved by the resolver, not the shell)', async () => {
    const seen: string[] = []
    const m = fakeMachine({ binaries: { '/opt/claude/bin/claude': '/opt/claude/bin/claude' } })
    await createCapabilityService({
      config: { ...config, claudeBin: '/opt/claude/bin/claude' },
      resolve: async (bin) => {
        seen.push(bin)
        return m.resolve(bin)
      },
      run: m.run,
      fetch: m.fetchFn,
    }).get()
    expect(seen).toContain('/opt/claude/bin/claude')
  })
})
