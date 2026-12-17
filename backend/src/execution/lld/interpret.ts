// From what the sandbox printed to what the candidate sees, for facade tests and stress runs
// (PLAN P8.4, P8.5). Shares the marker parsing and the compile-failure handling with the function
// problems; the part specific to LLD is comparing each step of a test and judging a scenario.
import type { RunKind, TestCaseResult, Verdict } from '@ip/shared'
import type { RawExecutionOutput } from '../types'
import {
  TRIMMED_COMPILE_CHARS,
  abnormalEnd,
  cleanSandboxText,
  clip,
  compileFailure,
  parseHarnessOutput,
  truncateOutput,
  withoutStackFrames,
  type HarnessEvent,
  type InterpretedRun,
} from '../verdicts'
import {
  describeCall,
  type LldExpectedScenario,
  type LldExpectedStep,
  type LldExpectedTest,
} from './common'

interface Common {
  raw: RawExecutionOutput
  runnerId: string
  language: string
  runKind: RunKind
  delimiter: string
  runTimeoutMs: number
}

export interface InterpretLldTestsInput extends Common {
  tests: readonly LldExpectedTest[]
}

export interface InterpretLldStressInput extends Common {
  scenarios: readonly LldExpectedScenario[]
}

interface Prepared {
  base: Pick<InterpretedRun, 'runKind' | 'runnerId' | 'language' | 'durationMs'>
  userStdout: string
  events: HarnessEvent[]
  byIndex: Map<number, HarnessEvent>
  stderrParts: string[]
  fatal: boolean
  finished: boolean
  crashed: boolean
  /** Why the run stopped early, or `null`. */
  ending: string | null
  timedOut: boolean
}

/** Either a final result (compile failure and the like) or the parsed run. */
function prepare(input: Common): { done: InterpretedRun } | { prepared: Prepared } {
  const { raw } = input
  const base = {
    runKind: input.runKind,
    runnerId: input.runnerId,
    language: input.language,
    durationMs: raw.durationMs,
  }
  const failedToCompile = compileFailure(raw, base)
  if (failedToCompile) return { done: failedToCompile }
  if (!raw.run) throw new Error('the sandbox returned neither a compile failure nor a run')

  const { userStdout, events } = parseHarnessOutput(raw.run.stdout, input.delimiter)
  const syntax = events.find((e) => typeof e.compileError === 'string')
  if (syntax) {
    return {
      done: {
        ...base,
        verdict: 'Compile Error',
        stdout: truncateOutput(userStdout),
        stderr: '',
        compileOutput: truncateOutput(
          cleanSandboxText(syntax.compileError ?? '').trim(),
          TRIMMED_COMPILE_CHARS,
        ),
      },
    }
  }
  if (events.length === 0 && /^(\w+\.)?SyntaxError\b/m.test(raw.run.stderr)) {
    return {
      done: {
        ...base,
        verdict: 'Compile Error',
        stdout: truncateOutput(userStdout),
        stderr: '',
        compileOutput: truncateOutput(
          withoutStackFrames(cleanSandboxText(raw.run.stderr)).trim(),
          TRIMMED_COMPILE_CHARS,
        ),
      },
    }
  }

  const stderrParts: string[] = []
  const cleaned = cleanSandboxText(raw.run.stderr)
  if (cleaned.trim() !== '') stderrParts.push(cleaned.trimEnd())
  const fatal = events.find((e) => typeof e.fatal === 'string')
  if (fatal?.fatal) stderrParts.push(fatal.fatal)

  const byIndex = new Map<number, HarnessEvent>()
  for (const event of events) {
    if (typeof event.i === 'number' && !byIndex.has(event.i)) byIndex.set(event.i, event)
  }
  const finished = events.some((e) => e.done === true)
  return {
    prepared: {
      base,
      userStdout,
      events,
      byIndex,
      stderrParts,
      fatal: fatal !== undefined,
      finished,
      crashed: !finished && fatal === undefined,
      ending: finished ? null : abnormalEnd(raw.run, input.runTimeoutMs),
      timedOut: raw.run.timedOut,
    },
  }
}

function unfinishedNote(p: Prepared, finishedCount: number, total: number, what: string): void {
  if (p.finished) return
  const note =
    p.ending ??
    (p.fatal ? null : `The program ended before running every ${what} (did it call exit?).`)
  if (note) {
    p.stderrParts.push(
      `${note} ${finishedCount} of ${total} ${what}${total === 1 ? '' : 's'} finished.`,
    )
  }
}

/** The first step of a test that did not go as required, as a failed result. */
function judgeTest(
  test: LldExpectedTest,
  event: HarnessEvent | undefined,
): { kind: 'wrong' | 'error' | 'pass'; result: TestCaseResult } {
  const fail = (
    kind: 'wrong' | 'error',
    fields: Partial<TestCaseResult>,
  ): { kind: 'wrong' | 'error' | 'pass'; result: TestCaseResult } => ({
    kind,
    result: { name: test.name, passed: false, hidden: false, ...fields },
  })
  if (!event || (event.steps === undefined && event.ctorError === undefined)) {
    return fail('error', { error: 'not run' })
  }
  if (event.ctorError !== undefined) {
    return fail('error', { error: clip(`creating the object threw ${event.ctorError}`) })
  }
  const outcomes = event.steps ?? []
  for (let i = 0; i < test.steps.length; i += 1) {
    const step: LldExpectedStep | undefined = test.steps[i]
    const outcome = outcomes[i]
    if (!step) break
    const where = `step ${i + 1}: ${describeCall(step.call, step.args)}`
    if (!outcome) return fail('error', { error: `${where} was not run` })
    if (step.throws) {
      if (outcome.e === undefined) {
        return fail('wrong', {
          error: `${where} should have thrown`,
          actual: clip(outcome.r ?? ''),
        })
      }
      continue
    }
    if (outcome.e !== undefined) {
      return fail('error', { error: clip(`${where} threw ${outcome.e}`) })
    }
    if (step.expect !== null && outcome.r !== step.expect) {
      return fail('wrong', {
        error: where,
        expected: clip(step.expect),
        actual: clip(outcome.r ?? ''),
      })
    }
  }
  return { kind: 'pass', result: { name: test.name, passed: true, hidden: false } }
}

/** The result of running the facade tests. */
export function interpretLldTests(input: InterpretLldTestsInput): InterpretedRun {
  const step = prepare(input)
  if ('done' in step) return step.done
  const p = step.prepared

  const results: TestCaseResult[] = []
  let anyError = false
  let anyWrong = false
  for (const test of input.tests) {
    const judged = judgeTest(test, p.byIndex.get(test.index))
    if (judged.kind === 'error') anyError = true
    if (judged.kind === 'wrong') anyWrong = true
    results.push(judged.result)
  }
  unfinishedNote(
    p,
    input.tests.filter((t) => p.byIndex.has(t.index)).length,
    input.tests.length,
    'test',
  )

  let verdict: Verdict
  if (p.timedOut && !p.finished) verdict = 'TLE'
  else if (p.fatal || p.crashed || anyError) verdict = 'Runtime Error'
  else if (anyWrong) verdict = 'Wrong Answer'
  else verdict = 'Accepted'
  return {
    ...p.base,
    verdict,
    stdout: truncateOutput(p.userStdout),
    stderr: truncateOutput(p.stderrParts.join('\n')),
    testResults: results,
  }
}

/** The result of a concurrency stress run: a broken rule, an exception or a deadlock is a race. */
export function interpretLldStress(input: InterpretLldStressInput): InterpretedRun {
  const step = prepare(input)
  if ('done' in step) return step.done
  const p = step.prepared

  const results: TestCaseResult[] = []
  let anyRace = false
  let anyError = false
  for (const scenario of input.scenarios) {
    const event = p.byIndex.get(scenario.index)
    if (!event || (event.ok === undefined && event.error === undefined)) {
      anyError = true
      results.push({ name: scenario.name, passed: false, hidden: false, error: 'not run' })
    } else if (event.error !== undefined) {
      anyError = true
      results.push({ name: scenario.name, passed: false, hidden: false, error: clip(event.error) })
    } else if (event.ok === true) {
      results.push({
        name: scenario.name,
        passed: true,
        hidden: false,
        actual: clip(event.detail ?? ''),
      })
    } else {
      anyRace = true
      results.push({
        name: scenario.name,
        passed: false,
        hidden: false,
        error: clip(event.detail ?? 'the scenario failed'),
      })
    }
  }
  unfinishedNote(
    p,
    input.scenarios.filter((s) => p.byIndex.has(s.index)).length,
    input.scenarios.length,
    'scenario',
  )

  let verdict: Verdict
  // A race found before the clock ran out is the more useful answer than a bare timeout.
  if (anyRace) verdict = 'Race Detected'
  else if (p.timedOut && !p.finished) verdict = 'TLE'
  else if (p.fatal || p.crashed || anyError) verdict = 'Runtime Error'
  else verdict = 'Accepted'
  return {
    ...p.base,
    verdict,
    stdout: truncateOutput(p.userStdout),
    stderr: truncateOutput(p.stderrParts.join('\n')),
    testResults: results,
  }
}
