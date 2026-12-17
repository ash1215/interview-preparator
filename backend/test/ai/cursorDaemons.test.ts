import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  parseLsofCwds,
  parseWorkerPids,
  stopWorkerDaemonsFor,
  type WorkerDaemon,
} from '../../src/ai/cursorDaemons'

const WORKER_LINE =
  '/Users/me/.local/share/cursor-agent/versions/2026.12.15-99da7c2/node /Users/me/.local/share/cursor-agent/versions/2026.12.15-99da7c2/index.js worker-server'

describe('parseWorkerPids', () => {
  it('finds only cursor-agent worker-server processes', () => {
    const ps = [
      '  101 /usr/bin/bash',
      `  202 ${WORKER_LINE}`,
      '  303 /Applications/Cursor.app/Contents/MacOS/Cursor --type=renderer',
      '  404 cursor-agent -p hello --resume abc',
      '  505 node /x/cursor-agent/index.js worker-server',
    ].join('\n')
    expect(parseWorkerPids(ps, 999)).toEqual([202, 505])
  })

  it('never includes this process, so the server cannot stop itself', () => {
    const ps = `  4242 ${WORKER_LINE}`
    expect(parseWorkerPids(ps, 4242)).toEqual([])
  })
})

describe('parseLsofCwds', () => {
  it('pairs each p<pid> record with its n<cwd> path', () => {
    const out = ['p202', 'fcwd', 'n/private/tmp/ws-a', 'p505', 'fcwd', 'n/Users/me/project'].join(
      '\n',
    )
    expect(parseLsofCwds(out)).toEqual([
      { pid: 202, cwd: '/private/tmp/ws-a' },
      { pid: 505, cwd: '/Users/me/project' },
    ])
  })

  it('returns nothing for empty output', () => {
    expect(parseLsofCwds('')).toEqual([])
  })
})

describe('stopWorkerDaemonsFor', () => {
  let root: string
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'ip-daemon-'))
  })
  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('signals only daemons whose cwd is exactly the session root', async () => {
    const real = realpathSync(root)
    const daemons: WorkerDaemon[] = [
      { pid: 11, cwd: real },
      { pid: 22, cwd: path.join(real, 'workspace') }, // inside, but not the root itself
      { pid: 33, cwd: '/Users/me/project' }, // a developer's own daemon
    ]
    const signals: Array<[number, NodeJS.Signals]> = []
    const stopped = await stopWorkerDaemonsFor(root, {
      list: async () => daemons,
      signal: (pid, sig) => signals.push([pid, sig]),
      isAlive: () => false,
    })
    expect(stopped).toBe(1)
    expect(signals).toEqual([[11, 'SIGTERM']])
  })

  it('escalates to SIGKILL when the daemon is still alive after the grace period', async () => {
    const real = realpathSync(root)
    const signals: Array<[number, NodeJS.Signals]> = []
    await stopWorkerDaemonsFor(root, {
      list: async () => [{ pid: 11, cwd: real }],
      signal: (pid, sig) => signals.push([pid, sig]),
      isAlive: () => true,
      graceMs: 0,
    })
    expect(signals).toEqual([
      [11, 'SIGTERM'],
      [11, 'SIGKILL'],
    ])
  })

  it('does nothing when no daemon matches', async () => {
    const signals: Array<[number, NodeJS.Signals]> = []
    const stopped = await stopWorkerDaemonsFor(root, {
      list: async () => [{ pid: 33, cwd: '/Users/me/project' }],
      signal: (pid, sig) => signals.push([pid, sig]),
      isAlive: () => false,
    })
    expect(stopped).toBe(0)
    expect(signals).toEqual([])
  })
})
