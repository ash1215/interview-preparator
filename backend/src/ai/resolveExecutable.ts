// Finds a CLI the way the user's terminal would (DESIGN §6.2). Apps started from Finder or an
// IDE get a minimal PATH, so `claude` installed by Homebrew or `~/.local/bin` is often missing.
// Asking a login shell fixes that. The name is passed as an argument, never interpolated.
import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import os from 'node:os'
import { stat, access, constants } from 'node:fs/promises'
import path from 'node:path'

const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const LOOKUP_TIMEOUT_MS = 5_000

export interface ResolveOptions {
  /** Overrides the login shell (tests). */
  shell?: string
  /** Overrides PATH for the fallback search (tests). */
  pathEnv?: string
  timeoutMs?: number
}

/** Successful lookups are cached for the life of the process. Misses are retried, since a
 * user may install the CLI while the app is running. */
const positiveCache = new Map<string, string>()

export function clearExecutableCache(): void {
  positiveCache.clear()
}

export function expandHome(p: string): string {
  if (p === '~') return homedir()
  if (p.startsWith('~/')) return path.join(homedir(), p.slice(2))
  return p
}

export async function isExecutableFile(file: string): Promise<boolean> {
  try {
    const info = await stat(file)
    if (!info.isFile()) return false
    await access(file, constants.X_OK)
    return true
  } catch {
    return false
  }
}

/**
 * Resolves `bin` to an absolute, executable path, or `null` when it cannot be found.
 * - A value containing a `/` (for example `~/.local/bin/claude`) is used as a path.
 * - A bare name is looked up through the login shell, then through `PATH`.
 * Throws only for a bare name that is not a plausible executable name.
 */
export async function resolveExecutable(
  bin: string,
  options: ResolveOptions = {},
): Promise<string | null> {
  const trimmed = bin.trim()
  if (trimmed.includes('/')) {
    const absolute = path.resolve(expandHome(trimmed))
    return (await isExecutableFile(absolute)) ? absolute : null
  }
  if (!NAME_PATTERN.test(trimmed)) {
    throw new Error(`"${bin}" is not a valid executable name`)
  }

  const cached = positiveCache.get(trimmed)
  if (cached !== undefined) return cached

  const viaShell = await lookupWithLoginShell(trimmed, options)
  const found = viaShell ?? (await lookupOnPath(trimmed, options.pathEnv ?? process.env.PATH ?? ''))
  if (found !== null) positiveCache.set(trimmed, found)
  return found
}

function lookupWithLoginShell(name: string, options: ResolveOptions): Promise<string | null> {
  const shell = options.shell ?? os.userInfo().shell ?? process.env.SHELL ?? '/bin/sh'
  return new Promise((resolve) => {
    const child = execFile(
      shell,
      // `-i` makes the shell read the rc files that set PATH. `$1` is the name, passed as an argument.
      ['-ic', 'command -v "$1"', 'sh', name],
      { timeout: options.timeoutMs ?? LOOKUP_TIMEOUT_MS, maxBuffer: 64 * 1024, windowsHide: true },
      (err, stdout) => {
        if (err) {
          resolve(null)
          return
        }
        // rc files may print banners; the answer is the last absolute path printed.
        const lines = String(stdout)
          .split('\n')
          .map((line) => line.trim())
          .filter((line) => line.startsWith('/'))
        const candidate = lines.at(-1)
        if (!candidate) {
          resolve(null)
          return
        }
        void isExecutableFile(candidate).then((ok) => resolve(ok ? candidate : null))
      },
    )
    child.stdin?.end()
  })
}

async function lookupOnPath(name: string, pathEnv: string): Promise<string | null> {
  for (const dir of pathEnv.split(':')) {
    if (!dir) continue
    const candidate = path.join(dir, name)
    if (await isExecutableFile(candidate)) return candidate
  }
  return null
}
