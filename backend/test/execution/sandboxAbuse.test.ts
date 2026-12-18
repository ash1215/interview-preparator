// PLAN P11.5: hostile candidate programs against a real Piston sandbox. Each one must be contained
// and the sandbox must still answer afterwards. Needs the sandbox, so it only runs when
// `IP_TEST_PISTON_URL` is set (for example `IP_TEST_PISTON_URL=http://127.0.0.1:5003`).
import { describe, expect, it } from 'vitest'
import { PistonRunner } from '../../src/execution/pistonRunner'
import type { RunOutcome } from '../../src/execution/types'

const url = process.env.IP_TEST_PISTON_URL

describe.skipIf(!url)('hostile programs in a real sandbox', () => {
  const runner = new PistonRunner({ baseUrl: url ?? '' })

  async function runPython(code: string): Promise<RunOutcome> {
    const out = await runner.run({
      language: 'python',
      files: [{ name: 'main.py', content: code }],
      compileTimeoutMs: 10_000,
      runTimeoutMs: 3_000,
      memoryLimitBytes: 256 * 1024 * 1024,
    })
    if (!out.run) throw new Error('the program did not run')
    return out.run
  }

  it(
    'contains a fork bomb: forks are refused and the run is ended',
    { timeout: 30_000 },
    async () => {
      const run = await runPython(
        [
          'import os',
          'forks = 0',
          'while True:',
          '    try:',
          '        os.fork()',
          '        forks += 1',
          '    except OSError as e:',
          '        print("fork refused", e)',
          '        break',
        ].join('\n'),
      )
      expect(run.stdout).toContain('fork refused')
      // Whatever survived is ended by the timeout, not left running.
      expect(run.exitCode === 0 && !run.timedOut).toBe(false)
    },
  )

  it(
    'kills a program that allocates far more memory than its limit',
    { timeout: 30_000 },
    async () => {
      const run = await runPython('x = bytearray(2 * 1024**3)\nprint("allocated", len(x))')
      expect(run.stdout).not.toContain('allocated')
      expect(run.exitCode).not.toBe(0)
    },
  )

  it(
    'stops a program that never stops writing, and keeps the output bounded',
    { timeout: 30_000 },
    async () => {
      const run = await runPython('import sys\nwhile True:\n    sys.stdout.write("x" * 100000)')
      expect(run.outputLimitExceeded).toBe(true)
      // Piston stops it at its own cap (1 MiB); the service trims what it stores further.
      expect(run.stdout.length).toBeLessThanOrEqual(1024 * 1024)
    },
  )

  it('ends an endless wait at the run timeout', { timeout: 30_000 }, async () => {
    const run = await runPython('import time\ntime.sleep(60)')
    expect(run.timedOut).toBe(true)
  })

  it(
    'has no network: neither an address nor a name can be reached',
    { timeout: 30_000 },
    async () => {
      const run = await runPython(
        [
          'import socket',
          'try:',
          '    socket.create_connection(("1.1.1.1", 80), timeout=3)',
          '    print("CONNECTED")',
          'except OSError as e:',
          '    print("address blocked")',
          'try:',
          '    print("RESOLVED", socket.gethostbyname("example.com"))',
          'except OSError as e:',
          '    print("name blocked")',
        ].join('\n'),
      )
      expect(run.stdout).toContain('address blocked')
      expect(run.stdout).toContain('name blocked')
      expect(run.stdout).not.toContain('CONNECTED')
      expect(run.stdout).not.toContain('RESOLVED')
    },
  )

  it(
    'cannot reach the host: no Docker socket, no home directories, no writes to /',
    { timeout: 30_000 },
    async () => {
      const run = await runPython(
        [
          'import os',
          'for p in ["/var/run/docker.sock", "/Users", "/root", "/proc/1/environ"]:',
          '    print(p, os.path.exists(p))',
          'try:',
          '    open("/escape.txt", "w").write("x")',
          '    print("WROTE")',
          'except OSError:',
          '    print("write refused")',
        ].join('\n'),
      )
      expect(run.stdout).toContain('/var/run/docker.sock False')
      expect(run.stdout).toContain('/Users False')
      expect(run.stdout).toContain('/root False')
      expect(run.stdout).toContain('/proc/1/environ False')
      expect(run.stdout).toContain('write refused')
      expect(run.stdout).not.toContain('WROTE')
    },
  )

  it('still runs ordinary code after all of that', { timeout: 30_000 }, async () => {
    const run = await runPython('print("still alive")')
    expect(run.stdout.trim()).toBe('still alive')
    expect(run.exitCode).toBe(0)
  })
})
