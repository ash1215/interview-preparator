// Terminates a CLI and everything it spawned (PLAN P3.9). Children are started detached, so each
// gets its own process group whose id equals the leader's pid. Signalling the group reaches
// helper processes that a direct `child.kill()` would miss.
import type { SpawnedChild, KillGroupFn } from './types'

export const TERM_GRACE_MS = 1500

const defaultKillGroup: KillGroupFn = (pid, signal) => {
  process.kill(-pid, signal)
}

export interface TerminateOptions {
  graceMs?: number
  killGroup?: KillGroupFn
}

/** Sends `signal` to the group, ignoring "already gone". Falls back to the leader on other errors. */
export function signalGroup(
  child: SpawnedChild,
  signal: NodeJS.Signals,
  killGroup: KillGroupFn,
): void {
  if (child.pid === undefined) return
  try {
    killGroup(child.pid, signal)
  } catch (err) {
    if (code(err) === 'ESRCH') return
    // EPERM and similar: try the leader alone so at least the main process stops.
    try {
      child.kill(signal)
    } catch {
      // Nothing more can be done; the caller still waits for the exit event below.
    }
  }
}

/**
 * SIGTERM the group, wait up to `graceMs` for the leader to exit, then SIGKILL the group.
 * Resolves once the leader has exited. Safe to call more than once.
 */
export async function terminateProcessGroup(
  child: SpawnedChild,
  options: TerminateOptions = {},
): Promise<void> {
  const killGroup = options.killGroup ?? defaultKillGroup
  const graceMs = options.graceMs ?? TERM_GRACE_MS
  signalGroup(child, 'SIGTERM', killGroup)
  if (await waitForExit(child, graceMs)) return
  signalGroup(child, 'SIGKILL', killGroup)
  await waitForExit(child, Number.POSITIVE_INFINITY)
}

/** Resolves true when the child has exited within `ms`. */
export function waitForExit(child: SpawnedChild, ms: number): Promise<boolean> {
  if (hasExited(child)) return Promise.resolve(true)
  return new Promise((resolve) => {
    const onExit = (): void => {
      clearTimeout(timer)
      resolve(true)
    }
    const timer = Number.isFinite(ms)
      ? setTimeout(() => {
          child.off('exit', onExit)
          resolve(hasExited(child))
        }, ms)
      : undefined
    child.once('exit', onExit)
  })
}

export function hasExited(child: SpawnedChild): boolean {
  return child.exitCode !== null || child.signalCode !== null
}

function code(err: unknown): string | undefined {
  return typeof err === 'object' && err !== null && 'code' in err
    ? String((err as { code: unknown }).code)
    : undefined
}
