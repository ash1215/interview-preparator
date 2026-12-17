// A stand-in for the sandbox for design problems: reads the data file the harness wrote and
// "calls" a JavaScript object the way the reflection runners do, then prints the same events.
import { LLD_STRESS_FILE, LLD_TESTS_FILE } from '../../../src/execution/lld/common'
import { okOutput } from '../../../src/execution/fakeRunner'
import type { ExecutionRequest, RawExecutionOutput } from '../../../src/execution/types'
import { delimiterOf, event } from './simulate'

export type Facade = Record<string, (...args: never[]) => unknown>
export type FacadeFactory = (construct: unknown[]) => Facade

interface TestLine {
  i: number
  construct: unknown[]
  steps: { call: string; args: unknown[] }[]
}

const linesOf = <T>(request: ExecutionRequest, name: string): T[] => {
  const file = request.files.find((f) => f.name === name)
  if (!file) throw new Error(`no ${name} in the request`)
  return file.content
    .split('\n')
    .filter((l) => l !== '')
    .map((l) => JSON.parse(l) as T)
}

const describeError = (err: unknown): string =>
  err instanceof Error ? `${err.name}: ${err.message}` : String(err)

/** Output of a runner that made every call of every test on `make(...)`. */
export function simulateLldTests(
  request: ExecutionRequest,
  make: FacadeFactory,
  options: { done?: boolean; stopAfter?: number; userOutput?: string } = {},
): RawExecutionOutput {
  const delimiter = delimiterOf(request)
  let stdout = options.userOutput ?? ''
  for (const test of linesOf<TestLine>(request, LLD_TESTS_FILE).slice(0, options.stopAfter)) {
    let facade: Facade
    try {
      facade = make(test.construct)
    } catch (err) {
      stdout += event(delimiter, { i: test.i, ctorError: describeError(err) })
      continue
    }
    const steps = test.steps.map((step) => {
      try {
        const method = facade[step.call]
        if (!method) throw new TypeError(`${step.call} is not a function`)
        const result = (method as (...a: unknown[]) => unknown).apply(facade, step.args)
        return { r: result === undefined ? 'null' : JSON.stringify(result) }
      } catch (err) {
        return { e: describeError(err) }
      }
    })
    stdout += event(delimiter, { i: test.i, steps })
  }
  if (options.done !== false) stdout += event(delimiter, { done: true })
  return okOutput(stdout)
}

/** Output of a stress runner where each scenario reports `outcome(index)`. */
export function simulateLldStress(
  request: ExecutionRequest,
  outcome: (index: number) => object = () => ({ ok: true, detail: 'held for 5 rounds' }),
  options: { done?: boolean } = {},
): RawExecutionOutput {
  const delimiter = delimiterOf(request)
  let stdout = ''
  for (const line of linesOf<{ i: number }>(request, LLD_STRESS_FILE)) {
    stdout += event(delimiter, { i: line.i, ...outcome(line.i) })
  }
  if (options.done !== false) stdout += event(delimiter, { done: true })
  return okOutput(stdout)
}
