// Stops the `cursor-agent worker-server` daemons that Cursor starts per workspace (DESIGN §6.4).
// Each turn starts one. It outlives the turn, is re-parented to launchd, and sits in its own
// process group, so a group kill does not reach it. It is found by command line and working
// directory, and stopped by pid. Only daemons whose working directory is exactly an interview's
// session root are touched, so a developer's own Cursor daemons (in their project folders) are safe.
import { execFile } from 'node:child_process'
import { realpath } from 'node:fs/promises'
import path from 'node:path'

export interface WorkerDaemon {
  pid: number
  /** Real path of the daemon's working directory (as `lsof` reports it). */
  cwd: string
}

export interface DaemonDeps {
  /** Lists every cursor-agent worker daemon. Injected so tests never list real processes. */
  list?: () => Promise<WorkerDaemon[]>
  signal?: (pid: number, signal: NodeJS.Signals) => void
  isAlive?: (pid: number) => boolean
  graceMs?: number
}

const WORKER_COMMAND = /\bcursor-agent\b.*\bworker-server\b/
const STOP_GRACE_MS = 1_500
const POLL_MS = 50

/** Runs a command and returns stdout even on a non-zero exit (lsof exits non-zero if a pid vanished). */
function stdoutOf(bin: string, args: string[]): Promise<string> {
  return new Promise((resolve) => {
    execFile(bin, args, { maxBuffer: 1024 * 1024, windowsHide: true }, (_err, stdout) => {
      resolve(String(stdout ?? ''))
    })
  })
}

/** Pids of worker daemons in `ps -axo pid=,command=` output, excluding this process. */
export function parseWorkerPids(psOutput: string, selfPid: number = process.pid): number[] {
  const pids: number[] = []
  for (const line of psOutput.split('\n')) {
    const match = /^\s*(\d+)\s+(.*)$/.exec(line)
    if (!match || !WORKER_COMMAND.test(match[2] ?? '')) continue
    const pid = Number(match[1])
    if (pid !== selfPid) pids.push(pid)
  }
  return pids
}

/** Parses `lsof -a -d cwd -Fn` output: `p<pid>` starts a record and `n<path>` gives its cwd. */
export function parseLsofCwds(lsofOutput: string): WorkerDaemon[] {
  const daemons: WorkerDaemon[] = []
  let currentPid: number | null = null
  for (const line of lsofOutput.split('\n')) {
    if (line.startsWith('p')) currentPid = Number(line.slice(1))
    else if (line.startsWith('n') && currentPid !== null) {
      daemons.push({ pid: currentPid, cwd: line.slice(1) })
    }
  }
  return daemons
}

/** Finds the running worker daemons and their working directories. macOS and Linux both ship ps and lsof. */
export async function listWorkerDaemons(): Promise<WorkerDaemon[]> {
  const pids = parseWorkerPids(await stdoutOf('ps', ['-axo', 'pid=,command=']))
  if (pids.length === 0) return []
  return parseLsofCwds(await stdoutOf('lsof', ['-a', '-d', 'cwd', '-Fn', '-p', pids.join(',')]))
}

function defaultIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    // EPERM means the process exists but belongs to someone else. That is not a daemon of ours.
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * Stops every worker daemon whose working directory is exactly `sessionRoot`.
 * SIGTERM first, then SIGKILL after the grace period. Returns the number of daemons it signalled.
 */
export async function stopWorkerDaemonsFor(
  sessionRoot: string,
  deps: DaemonDeps = {},
): Promise<number> {
  const root = await realpath(sessionRoot).catch(() => path.resolve(sessionRoot))
  const list = deps.list ?? listWorkerDaemons
  const signal = deps.signal ?? ((pid, sig) => process.kill(pid, sig))
  const isAlive = deps.isAlive ?? defaultIsAlive
  const graceMs = deps.graceMs ?? STOP_GRACE_MS

  const targets = (await list()).filter((daemon) => daemon.cwd === root)
  for (const daemon of targets) {
    sendQuietly(daemon.pid, 'SIGTERM', signal)
  }
  for (const daemon of targets) {
    if (await waitUntilGone(daemon.pid, graceMs, isAlive)) continue
    sendQuietly(daemon.pid, 'SIGKILL', signal)
  }
  return targets.length
}

function sendQuietly(
  pid: number,
  sig: NodeJS.Signals,
  signal: (pid: number, signal: NodeJS.Signals) => void,
): void {
  try {
    signal(pid, sig)
  } catch {
    // Already gone, or not ours to signal. Either way there is nothing more to do.
  }
}

/** Polls until the pid is gone or `graceMs` passes. Returns true when it is gone. */
async function waitUntilGone(
  pid: number,
  graceMs: number,
  isAlive: (pid: number) => boolean,
): Promise<boolean> {
  const deadline = Date.now() + graceMs
  while (isAlive(pid)) {
    if (Date.now() >= deadline) return false
    await new Promise((resolve) => setTimeout(resolve, POLL_MS))
  }
  return true
}
