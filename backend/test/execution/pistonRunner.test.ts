import { describe, expect, it } from 'vitest'
import { PistonRunner } from '../../src/execution/pistonRunner'
import { SandboxError, type ExecutionRequest } from '../../src/execution/types'

const request: ExecutionRequest = {
  language: 'cpp',
  files: [
    { name: 'solution.cpp', content: 'int main(){}' },
    { name: 'cases.txt', content: '' },
  ],
  stdin: 'in',
  compileTimeoutMs: 10_000,
  runTimeoutMs: 5_000,
  memoryLimitBytes: 256 * 1024 * 1024,
}

function runnerWith(answer: (body: Record<string, unknown>) => Response | Promise<Response>) {
  const bodies: Record<string, unknown>[] = []
  const urls: string[] = []
  const fetchStub = (async (url: URL | string, init?: RequestInit) => {
    urls.push(String(url))
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>
    bodies.push(body)
    return answer(body)
  }) as typeof fetch
  return {
    runner: new PistonRunner({ baseUrl: 'http://sandbox.test:2000', fetch: fetchStub }),
    bodies,
    urls,
  }
}

const json = (value: unknown, status = 200): Response =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })

describe('PistonRunner', () => {
  it('sends the files, the limits and the language id Piston uses', async () => {
    const { runner, bodies, urls } = runnerWith(() =>
      json({ language: 'c++', run: { stdout: 'ok', stderr: '', code: 0, signal: null } }),
    )
    await runner.run(request)
    expect(urls).toEqual(['http://sandbox.test:2000/api/v2/execute'])
    expect(bodies[0]).toMatchObject({
      language: 'c++',
      version: '*',
      files: [
        { name: 'solution.cpp', content: 'int main(){}' },
        { name: 'cases.txt', content: '' },
      ],
      stdin: 'in',
      compile_timeout: 10_000,
      run_timeout: 5_000,
      run_memory_limit: 256 * 1024 * 1024,
    })
  })

  it('returns compile and run output', async () => {
    const { runner } = runnerWith(() =>
      json({
        compile: { output: 'warn', code: 0 },
        run: { stdout: 'out', stderr: 'err', code: 3, signal: null, status: 'RE' },
      }),
    )
    const raw = await runner.run(request)
    expect(raw.compile).toEqual({ exitCode: 0, output: 'warn', timedOut: false })
    expect(raw.run).toEqual({
      exitCode: 3,
      signal: null,
      stdout: 'out',
      stderr: 'err',
      timedOut: false,
      oomKilled: false,
      outputLimitExceeded: false,
    })
  })

  it('reports a failed compile without a run', async () => {
    const { runner } = runnerWith(() => json({ compile: { output: 'bad', code: 1 } }))
    const raw = await runner.run(request)
    expect(raw.compile?.exitCode).toBe(1)
    expect(raw.run).toBeUndefined()
  })

  it('maps isolate statuses', async () => {
    const stage = (status: string, extra: object = {}) =>
      runnerWith(() =>
        json({ run: { stdout: '', stderr: '', code: null, signal: 'SIGKILL', status, ...extra } }),
      )
    expect((await stage('TO').runner.run(request)).run).toMatchObject({
      timedOut: true,
      oomKilled: false,
    })
    expect((await stage('OL').runner.run(request)).run?.outputLimitExceeded).toBe(true)
    expect((await stage('EL').runner.run(request)).run?.outputLimitExceeded).toBe(true)
    expect(
      (await stage('SG', { memory: request.memoryLimitBytes }).runner.run(request)).run,
    ).toMatchObject({ oomKilled: true, timedOut: false })
    expect((await stage('SG', { memory: 1000 }).runner.run(request)).run?.oomKilled).toBe(false)
  })

  it('raises a sandbox error when Piston refuses the request', async () => {
    const { runner } = runnerWith(() =>
      json({ message: 'run_timeout cannot exceed the configured limit of 3000' }, 400),
    )
    await expect(runner.run(request)).rejects.toThrow(/run_timeout cannot exceed/)
    await expect(runner.run(request)).rejects.toBeInstanceOf(SandboxError)
  })

  it('raises a sandbox error for an answer it cannot read', async () => {
    const { runner } = runnerWith(() => new Response('<html>', { status: 200 }))
    await expect(runner.run(request)).rejects.toThrow(/unexpected answer/)
  })

  it('says how to start the sandbox when it is unreachable', async () => {
    const runner = new PistonRunner({
      baseUrl: 'http://sandbox.test:2000',
      fetch: (async () => {
        throw new TypeError('fetch failed')
      }) as typeof fetch,
    })
    const error = await runner.run(request).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(SandboxError)
    expect((error as SandboxError).code).toBe('SANDBOX_UNAVAILABLE')
    expect((error as SandboxError).message).toContain('docker compose')
  })

  it('lets a caller cancel the call', async () => {
    const controller = new AbortController()
    const runner = new PistonRunner({
      baseUrl: 'http://sandbox.test:2000',
      fetch: ((_url: unknown, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
        })) as typeof fetch,
    })
    const pending = runner.run(request, controller.signal)
    controller.abort(new Error('cancelled'))
    await expect(pending).rejects.toThrow('cancelled')
  })

  it('knows which languages it can run', () => {
    const runner = new PistonRunner({ baseUrl: 'http://x', languages: ['python'] })
    expect(runner.supportsLanguage('python')).toBe(true)
    expect(runner.supportsLanguage('java')).toBe(false)
  })

  it('refuses a language Piston has no id for', async () => {
    const runner = new PistonRunner({ baseUrl: 'http://x' })
    await expect(runner.run({ ...request, language: 'cobol' as never })).rejects.toThrow(
      /no runtime/,
    )
  })
})
