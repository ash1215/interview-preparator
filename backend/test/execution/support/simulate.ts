// A stand-in for the sandbox: reads the files the harness built, "runs" a JavaScript function on
// each case and answers the way a real runner does. Tests use it to drive the service and the
// verdict logic without any sandbox.
import type { FunctionProblemSpec } from '@ip/shared'
import { CASES_FILE, canonicalize } from '../../../src/execution/harness'
import type { ExecutionRequest, RawExecutionOutput } from '../../../src/execution/types'
import { okOutput } from '../../../src/execution/fakeRunner'

export function delimiterOf(request: ExecutionRequest): string {
  for (const file of request.files) {
    const match = /__IP_[0-9a-f]{16}__/.exec(file.content)
    if (match) return match[0]
  }
  throw new Error('no runner marker in the request')
}

export function casesOf(request: ExecutionRequest): { index: number; args: unknown[] }[] {
  const file = request.files.find((f) => f.name === CASES_FILE)
  if (!file) throw new Error('no cases file in the request')
  return file.content
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => {
      const tab = line.indexOf('\t')
      return {
        index: Number(line.slice(0, tab)),
        args: JSON.parse(line.slice(tab + 1)) as unknown[],
      }
    })
}

export const event = (delimiter: string, payload: object): string =>
  `\n${delimiter}${JSON.stringify(payload)}\n`

/**
 * Output of a runner that called `compute` for every case. A thrown error becomes a per-case
 * error; `done` can be left out to look like a program that stopped early.
 */
export function simulateRun(
  request: ExecutionRequest,
  spec: FunctionProblemSpec,
  compute: (args: unknown[], index: number) => unknown,
  options: { userOutput?: string; done?: boolean; stopAfter?: number } = {},
): RawExecutionOutput {
  const delimiter = delimiterOf(request)
  let stdout = options.userOutput ?? ''
  const cases = casesOf(request).slice(0, options.stopAfter)
  for (const c of cases) {
    try {
      const value = compute(c.args, c.index)
      stdout += event(delimiter, {
        i: c.index,
        actual: canonicalize(spec.returns, value, spec.compare),
      })
    } catch (err) {
      stdout += event(delimiter, {
        i: c.index,
        error: err instanceof Error ? err.message : 'error',
      })
    }
  }
  if (options.done !== false) stdout += event(delimiter, { done: true })
  return okOutput(stdout)
}
