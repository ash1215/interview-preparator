// From what the sandbox reported to what the candidate sees (PLAN P6.6): parse the runner's
// marker lines, compare results with the expected values, and pick the verdict.
import type { ExecutionResult, RunKind, TestCaseResult, Verdict } from '@ip/shared'
import type { HarnessCase } from './harness/common'
import { MAX_OUTPUT_CHARS, type RawExecutionOutput, type RunOutcome } from './types'

export type InterpretedRun = Omit<ExecutionResult, 'id' | 'createdAt'>

export interface HarnessEvent {
  i?: number
  actual?: string
  error?: string
  done?: boolean
  compileError?: string
  fatal?: string
  /** LLD tests: the outcome of each step of one test (`r` the returned value, `e` what was thrown). */
  steps?: { r?: string; e?: string }[]
  /** LLD: the constructor of the facade class threw. */
  ctorError?: string
  /** LLD stress: whether the scenario held, and what broke when it did not. */
  ok?: boolean
  detail?: string
}

export interface ParsedHarnessOutput {
  /** What the candidate's own code printed, with the runner's lines removed. */
  userStdout: string
  events: HarnessEvent[]
}

/** The longest expected/actual/error text kept for one test; a huge value helps nobody. */
export const MAX_VALUE_CHARS = 4000

export function clip(text: string): string {
  return text.length <= MAX_VALUE_CHARS
    ? text
    : `${text.slice(0, MAX_VALUE_CHARS)}... (${text.length - MAX_VALUE_CHARS} more characters)`
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * The runner writes `\n<marker><json>\n` for every event. Only lines that carry this run's
 * random marker count: anything else the candidate prints stays ordinary output.
 */
export function parseHarnessOutput(stdout: string, delimiter: string): ParsedHarnessOutput {
  const events: HarnessEvent[] = []
  const pattern = new RegExp(`\\n${escapeRegExp(delimiter)}([^\\n]*)\\n`, 'g')
  const userStdout = stdout.replace(pattern, (_match, payload: string) => {
    try {
      const value: unknown = JSON.parse(payload)
      if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
        events.push(value as HarnessEvent)
      }
    } catch {
      // A line cut off by an output limit. The missing `done` event reports it.
    }
    return ''
  })
  return { userStdout, events }
}

/** Sandbox paths and runtime noise that tell the candidate nothing. */
export function cleanSandboxText(text: string): string {
  return text
    .replaceAll('/box/submission/', '')
    .split('\n')
    .filter((line) => !line.startsWith('Sandbox keeper received'))
    .join('\n')
}

/** Drops the interpreter's own stack frames (`    at ...`), which say nothing about the candidate's code. */
export function withoutStackFrames(text: string): string {
  const cut = text.search(/\n {4}at /)
  return cut === -1 ? text : text.slice(0, cut)
}

export function truncateOutput(text: string, limit = MAX_OUTPUT_CHARS): string {
  return text.length <= limit ? text : `${text.slice(0, limit)}\n…[output truncated]`
}

export const TRIMMED_COMPILE_CHARS = 8_000

export function compileFailure(
  raw: RawExecutionOutput,
  base: Pick<InterpretedRun, 'runKind' | 'runnerId' | 'language' | 'durationMs'>,
): InterpretedRun | null {
  if (!raw.compile || (raw.compile.exitCode === 0 && !raw.compile.timedOut)) return null
  const output = raw.compile.timedOut
    ? `${raw.compile.output}\n[the compiler ran out of time]`
    : raw.compile.output
  return {
    ...base,
    verdict: 'Compile Error',
    stdout: '',
    stderr: '',
    compileOutput: truncateOutput(cleanSandboxText(output).trim(), TRIMMED_COMPILE_CHARS),
  }
}

/** Why the program ended without finishing, or `null` when it ran to the end. */
export function abnormalEnd(run: RunOutcome, timeLimitMs: number): string | null {
  if (run.timedOut) return `Time limit exceeded (${timeLimitMs} ms).`
  if (run.oomKilled) return 'The program was stopped: memory limit exceeded.'
  if (run.outputLimitExceeded) return 'The program was stopped: it printed too much output.'
  if (run.signal) return `The program was stopped by ${run.signal}.`
  if (run.exitCode !== 0 && run.exitCode !== null)
    return `The program exited with code ${run.exitCode}.`
  return null
}

export interface InterpretFunctionRunInput {
  raw: RawExecutionOutput
  runnerId: string
  language: string
  runKind: RunKind
  delimiter: string
  cases: ReadonlyArray<HarnessCase & { expected: string | null }>
  runTimeoutMs: number
}

/** The result of a run driven by a function harness (sample, hidden or custom case). */
export function interpretFunctionRun(input: InterpretFunctionRunInput): InterpretedRun {
  const { raw, runnerId, language, runKind, cases, runTimeoutMs } = input
  const base = { runKind, runnerId, language, durationMs: raw.durationMs }
  const failedToCompile = compileFailure(raw, base)
  if (failedToCompile) return failedToCompile
  if (!raw.run) throw new Error('the sandbox returned neither a compile failure nor a run')

  const { userStdout, events } = parseHarnessOutput(raw.run.stdout, input.delimiter)

  const syntax = events.find((e) => typeof e.compileError === 'string')
  if (syntax) {
    return {
      ...base,
      verdict: 'Compile Error',
      stdout: truncateOutput(userStdout),
      stderr: '',
      compileOutput: truncateOutput(
        cleanSandboxText(syntax.compileError ?? '').trim(),
        TRIMMED_COMPILE_CHARS,
      ),
    }
  }

  // Interpreted languages without a separate compile step (JavaScript) report a syntax error as a
  // crash before the runner prints anything.
  if (events.length === 0 && /^(\w+\.)?SyntaxError\b/m.test(raw.run.stderr)) {
    return {
      ...base,
      verdict: 'Compile Error',
      stdout: truncateOutput(userStdout),
      stderr: '',
      compileOutput: truncateOutput(
        withoutStackFrames(cleanSandboxText(raw.run.stderr)).trim(),
        TRIMMED_COMPILE_CHARS,
      ),
    }
  }

  const stderrParts: string[] = []
  const cleanedStderr = cleanSandboxText(raw.run.stderr)
  if (cleanedStderr.trim() !== '') stderrParts.push(cleanedStderr.trimEnd())
  const fatal = events.find((e) => typeof e.fatal === 'string')
  if (fatal?.fatal) stderrParts.push(fatal.fatal)

  const byIndex = new Map<number, HarnessEvent>()
  for (const event of events) {
    if (typeof event.i === 'number' && !byIndex.has(event.i)) byIndex.set(event.i, event)
  }
  const finished = events.some((e) => e.done === true)
  const ending = finished ? null : abnormalEnd(raw.run, runTimeoutMs)
  const crashed = !finished && !fatal

  const results: TestCaseResult[] = []
  let anyError = false
  let anyWrong = false
  for (const testCase of cases) {
    const event = byIndex.get(testCase.index)
    let result: TestCaseResult
    if (!event || (event.actual === undefined && event.error === undefined)) {
      anyError = true
      result = {
        name: testCase.name,
        passed: false,
        hidden: testCase.hidden,
        ...(testCase.hidden ? {} : { error: 'not run' }),
      }
    } else if (event.error !== undefined) {
      anyError = true
      result = {
        name: testCase.name,
        passed: false,
        hidden: testCase.hidden,
        ...(testCase.hidden ? {} : { error: clip(event.error) }),
      }
    } else if (testCase.expected === null) {
      // A custom case has nothing to compare with: show what came back.
      result = {
        name: testCase.name,
        passed: true,
        hidden: false,
        actual: clip(event.actual ?? ''),
      }
    } else {
      const passed = event.actual === testCase.expected
      if (!passed) anyWrong = true
      result = testCase.hidden
        ? { name: testCase.name, passed, hidden: true }
        : {
            name: testCase.name,
            passed,
            hidden: false,
            expected: clip(testCase.expected),
            actual: clip(event.actual ?? ''),
          }
    }
    results.push(result)
  }

  if (!finished) {
    const finishedCount = cases.filter((c) => byIndex.has(c.index)).length
    const note =
      ending ?? (fatal ? null : 'The program ended before running every test (did it call exit?).')
    if (note) {
      stderrParts.push(
        `${note} ${finishedCount} of ${cases.length} test${cases.length === 1 ? '' : 's'} finished.`,
      )
    }
  }

  let verdict: Verdict
  if (raw.run.timedOut && !finished) verdict = 'TLE'
  else if (fatal || crashed || anyError) verdict = 'Runtime Error'
  else if (anyWrong) verdict = 'Wrong Answer'
  else verdict = runKind === 'custom_stdin' ? 'ok' : 'Accepted'

  return {
    ...base,
    verdict,
    stdout: truncateOutput(userStdout),
    stderr: truncateOutput(stderrParts.join('\n')),
    testResults: results,
  }
}

/** The result of running a program as it is, with optional standard input. */
export function interpretScriptRun(
  raw: RawExecutionOutput,
  info: { runnerId: string; language: string; runTimeoutMs: number },
): InterpretedRun {
  const base = {
    runKind: 'custom_stdin' as const,
    runnerId: info.runnerId,
    language: info.language,
    durationMs: raw.durationMs,
  }
  const failedToCompile = compileFailure(raw, base)
  if (failedToCompile) return failedToCompile
  if (!raw.run) throw new Error('the sandbox returned neither a compile failure nor a run')

  const note = abnormalEnd(raw.run, info.runTimeoutMs)
  const stderr = [cleanSandboxText(raw.run.stderr).trimEnd(), note ?? '']
    .filter((p) => p !== '')
    .join('\n')
  let verdict: Verdict = 'ok'
  if (raw.run.timedOut) verdict = 'TLE'
  else if (note) verdict = 'Runtime Error'
  return {
    ...base,
    verdict,
    stdout: truncateOutput(raw.run.stdout),
    stderr: truncateOutput(stderr),
  }
}
