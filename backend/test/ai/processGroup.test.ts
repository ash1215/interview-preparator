// These tests start real processes. They check outcomes (is the helper still alive?), not timing.
import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import type { Readable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { terminateProcessGroup } from '../../src/ai/processGroup'
import type { SpawnedChild } from '../../src/ai/types'

function asSpawned(child: ChildProcess): SpawnedChild {
  return child as unknown as SpawnedChild
}

/** Resolves with the first line the process prints. Event-driven: no polling. */
function firstLine(child: ChildProcess): Promise<string> {
  return new Promise((resolve, reject) => {
    let buffer = ''
    child.stdout?.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8')
      const newline = buffer.indexOf('\n')
      if (newline !== -1) resolve(buffer.slice(0, newline).trim())
    })
    child.once('error', reject)
  })
}

/** True while a process with this pid exists and has not been reaped. Zombies count as gone. */
function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
  } catch {
    return false
  }
  return true
}

describe('terminateProcessGroup', () => {
  it('stops a helper that the leader started, which a direct kill would miss', async () => {
    // The leader starts a background helper that inherits its stdout, prints the helper's pid,
    // then waits on it. The helper holds the pipe open, so the pipe only reaches `end` after
    // every process that writes to it has exited. That is the event this test waits for.
    // (Checking `kill(pid, 0)` instead would race, because a killed helper lingers as a zombie.)
    const leader = spawn('sh', ['-c', 'sleep 30 & echo $!; wait'], {
      detached: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    const helperPid = Number(await firstLine(leader))
    expect(isRunning(helperPid)).toBe(true)
    const pipeClosed = once(leader.stdout as Readable, 'end')

    await terminateProcessGroup(asSpawned(leader), { graceMs: 1_000 })
    await pipeClosed

    expect(leader.exitCode !== null || leader.signalCode !== null).toBe(true)
  })

  it('escalates to SIGKILL when the process ignores SIGTERM', async () => {
    // The shell prints "ready" only after it installed the ignore-TERM trap. Signalling earlier
    // would test a race, not the escalation.
    const stubborn = spawn('sh', ['-c', 'trap "" TERM; echo ready; sleep 30'], {
      detached: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    expect(await firstLine(stubborn)).toBe('ready')
    const exited = new Promise<NodeJS.Signals | null>((resolve) =>
      stubborn.once('exit', (_code, signal) => resolve(signal)),
    )

    await terminateProcessGroup(asSpawned(stubborn), { graceMs: 100 })

    expect(await exited).toBe('SIGKILL')
  })

  it('is a no-op for a process that has already exited', async () => {
    const quick = spawn('sh', ['-c', 'exit 0'], {
      detached: true,
      stdio: ['ignore', 'ignore', 'ignore'],
    })
    await new Promise((resolve) => quick.once('exit', resolve))
    await expect(terminateProcessGroup(asSpawned(quick), { graceMs: 10 })).resolves.toBeUndefined()
  })
})
