import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { clearExecutableCache, expandHome, resolveExecutable } from '../../src/ai/resolveExecutable'
import { runCommand } from '../../src/ai/cliRunner'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'ip-bin-'))
  clearExecutableCache()
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

function executable(name: string, body = '#!/bin/sh\necho ok\n'): string {
  const file = path.join(dir, name)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, body)
  chmodSync(file, 0o755)
  return file
}

/** A stand-in for a login shell. It ignores its arguments and prints what a real rc file might. */
function fakeShell(printed: string[]): string {
  const script = path.join(dir, 'fake-shell')
  const lines = printed.map((l) => `echo '${l}'`).join('\n')
  writeFileSync(script, `#!/bin/sh\n${lines}\n`)
  chmodSync(script, 0o755)
  return script
}

describe('resolveExecutable', () => {
  it('uses an absolute path directly when it is executable', async () => {
    const bin = executable('claude')
    expect(await resolveExecutable(bin, { shell: '/nonexistent' })).toBe(bin)
  })

  it('returns null for a missing or non-executable path', async () => {
    expect(await resolveExecutable(path.join(dir, 'missing'))).toBeNull()
    const plain = path.join(dir, 'plain.txt')
    writeFileSync(plain, 'not a program')
    chmodSync(plain, 0o644)
    expect(await resolveExecutable(plain)).toBeNull()
  })

  it('finds a bare name through the login shell, ignoring banner lines', async () => {
    const bin = executable('cursor-agent')
    const shell = fakeShell(['Welcome to zsh', '', bin])
    expect(await resolveExecutable('cursor-agent', { shell, pathEnv: '' })).toBe(bin)
  })

  it('falls back to PATH when the login shell does not know the name', async () => {
    const bin = executable('claude')
    const shell = fakeShell([])
    expect(await resolveExecutable('claude', { shell, pathEnv: `/nope:${dir}` })).toBe(bin)
  })

  it('falls back to PATH when the login shell cannot be started', async () => {
    const bin = executable('claude')
    expect(await resolveExecutable('claude', { shell: '/does/not/exist', pathEnv: dir })).toBe(bin)
  })

  it('returns null when neither the shell nor PATH has it', async () => {
    expect(
      await resolveExecutable('definitely-not-installed', {
        shell: '/does/not/exist',
        pathEnv: dir,
      }),
    ).toBeNull()
  })

  it('does not cache a miss, so a CLI installed later is found', async () => {
    const shell = fakeShell([])
    expect(await resolveExecutable('late-tool', { shell, pathEnv: dir })).toBeNull()
    const bin = executable('late-tool')
    expect(await resolveExecutable('late-tool', { shell, pathEnv: dir })).toBe(bin)
  })

  it('refuses names that could be used for shell injection', async () => {
    for (const bad of ['claude;rm -rf ~', '$(id)', 'a b', '-n', '']) {
      await expect(
        resolveExecutable(bad, { shell: '/does/not/exist', pathEnv: '' }),
      ).rejects.toThrow(/not a valid executable name/)
    }
  })

  it('expands a leading tilde in path-like values', () => {
    expect(expandHome('~/bin/claude')).toBe(path.join(process.env.HOME ?? '', 'bin/claude'))
    expect(expandHome('/abs/claude')).toBe('/abs/claude')
  })
})

describe('runCommand', () => {
  it('returns output and exit code', async () => {
    const res = await runCommand(
      process.execPath,
      ['-e', 'process.stdout.write("hi"); process.exit(3)'],
      5_000,
    )
    expect(res).toEqual({ exitCode: 3, stdout: 'hi', stderr: '', timedOut: false })
  })

  it('kills a command that exceeds the timeout', async () => {
    const res = await runCommand(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], 200)
    expect(res.timedOut).toBe(true)
    expect(res.exitCode).toBeNull()
  })

  it('reports a missing binary without throwing', async () => {
    const res = await runCommand(path.join(dir, 'nope'), [], 1_000)
    expect(res.exitCode).toBeNull()
    expect(res.timedOut).toBe(false)
  })
})
