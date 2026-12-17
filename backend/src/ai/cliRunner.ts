// Runs a short-lived CLI command (version, auth status) with a hard timeout and capped output.
import { execFile } from 'node:child_process'

export interface CommandResult {
  /** `null` when the process could not be started (for example ENOENT). */
  exitCode: number | null
  stdout: string
  stderr: string
  timedOut: boolean
}

export const MAX_COMMAND_OUTPUT_BYTES = 256 * 1024

export function runCommand(
  bin: string,
  args: readonly string[],
  timeoutMs: number,
): Promise<CommandResult> {
  return new Promise((resolve) => {
    const child = execFile(
      bin,
      [...args],
      { timeout: timeoutMs, maxBuffer: MAX_COMMAND_OUTPUT_BYTES, windowsHide: true },
      (err, stdout, stderr) => {
        const exitCode = err ? (typeof err.code === 'number' ? err.code : null) : 0
        resolve({
          exitCode,
          stdout: String(stdout),
          stderr: String(stderr),
          timedOut: Boolean(err && err.killed && err.signal),
        })
      },
    )
    // Some CLIs wait on stdin; closing it lets them finish instead of hanging.
    child.stdin?.end()
  })
}
