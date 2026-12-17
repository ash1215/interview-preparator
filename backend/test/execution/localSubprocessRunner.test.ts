// Runs real child processes, using the Node.js that runs the tests as the "interpreter", so the
// tests need nothing else installed.
import { readdirSync } from 'node:fs'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocalSubprocessRunner } from '../../src/execution/localSubprocessRunner'
import { MAX_OUTPUT_CHARS, SandboxError, type ExecutionRequest } from '../../src/execution/types'

let root: string
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'ip-local-test-'))
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

const runner = () =>
  new LocalSubprocessRunner({ tempRoot: root, commands: { node: process.execPath } })

const js = (code: string, extra: Partial<ExecutionRequest> = {}): ExecutionRequest => ({
  language: 'javascript',
  files: [{ name: 'main.js', content: code }],
  compileTimeoutMs: 5_000,
  runTimeoutMs: 5_000,
  memoryLimitBytes: 1 << 28,
  ...extra,
})

describe('LocalSubprocessRunner', () => {
  it('runs a program and returns its output and exit code', async () => {
    const raw = await runner().run(js('console.log("hi"); console.error("e"); process.exit(3)'))
    expect(raw.run).toMatchObject({ exitCode: 3, stdout: 'hi\n', stderr: 'e\n', timedOut: false })
    expect(raw.compile).toBeUndefined()
  })

  it('passes standard input', async () => {
    const raw = await runner().run(
      js('process.stdin.on("data", (d) => process.stdout.write(String(d).toUpperCase()))', {
        stdin: 'abc',
      }),
    )
    expect(raw.run?.stdout).toBe('ABC')
  })

  it('writes every file, including ones in folders', async () => {
    const raw = await runner().run(
      js('console.log(require("./lib/util.js").n)', {
        files: [
          { name: 'main.js', content: 'console.log(require("./lib/util.js").n)' },
          { name: 'lib/util.js', content: 'exports.n = 42' },
        ],
      }),
    )
    expect(raw.run?.stdout).toBe('42\n')
  })

  it('stops a program that runs too long', async () => {
    const raw = await runner().run(js('while (true) {}', { runTimeoutMs: 300 }))
    expect(raw.run?.timedOut).toBe(true)
    expect(raw.run?.exitCode).toBeNull()
  })

  it('stops a program that prints too much', async () => {
    const raw = await runner().run(
      js('setInterval(() => process.stdout.write("x".repeat(100000)), 1)', {
        runTimeoutMs: 20_000,
      }),
    )
    expect(raw.run?.outputLimitExceeded).toBe(true)
    expect(raw.run?.stdout.length ?? 0).toBeLessThanOrEqual(MAX_OUTPUT_CHARS + 200_000)
  })

  it('does not hand the backend environment to the program', async () => {
    process.env.IP_TEST_SECRET = 'do-not-leak'
    try {
      const raw = await runner().run(js('console.log(process.env.IP_TEST_SECRET ?? "none")'))
      expect(raw.run?.stdout).toBe('none\n')
    } finally {
      delete process.env.IP_TEST_SECRET
    }
  })

  it('removes the run directory afterwards, also after a failure', async () => {
    await runner().run(js('process.exit(1)'))
    await runner().run(js('while (true) {}', { runTimeoutMs: 200 }))
    expect(readdirSync(root)).toEqual([])
  })

  it('refuses a file name that leaves the run directory', async () => {
    await expect(
      runner().run(js('', { files: [{ name: '../escape.js', content: 'x' }] })),
    ).rejects.toBeInstanceOf(SandboxError)
    expect(readdirSync(root)).toEqual([])
  })

  it('reports a missing interpreter as a sandbox error', async () => {
    const missing = new LocalSubprocessRunner({
      tempRoot: root,
      commands: { node: '/definitely/not/here' },
    })
    await expect(missing.run(js('1'))).rejects.toThrow(/Could not start/)
  })

  it('cancels a run', async () => {
    const controller = new AbortController()
    const pending = runner().run(js('while (true) {}', { runTimeoutMs: 10_000 }), controller.signal)
    setTimeout(() => controller.abort(), 100)
    await expect(pending).rejects.toBeInstanceOf(SandboxError)
  })

  it('does not run TypeScript', () => {
    expect(runner().supportsLanguage('typescript')).toBe(false)
    expect(runner().supportsLanguage('python')).toBe(true)
  })
})
