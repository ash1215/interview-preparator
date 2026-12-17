import { describe, expect, it } from 'vitest'
import type { HarnessCase } from '../../src/execution/harness'
import {
  MAX_OUTPUT_CHARS,
  type RawExecutionOutput,
  type RunOutcome,
} from '../../src/execution/types'
import {
  cleanSandboxText,
  interpretFunctionRun,
  interpretScriptRun,
  parseHarnessOutput,
  truncateOutput,
} from '../../src/execution/verdicts'
import { event } from './support/simulate'

const D = '__IP_0123456789abcdef__'

type Case = HarnessCase & { expected: string | null }
const cases: Case[] = [
  { index: 0, name: 'Sample 1', hidden: false, args: [], expected: '[0,1]' },
  { index: 1, name: 'Sample 2', hidden: false, args: [], expected: '[1,2]' },
  { index: 2, name: 'Hidden 1', hidden: true, args: [], expected: '[2,3]' },
]

function run(extra: Partial<RunOutcome> = {}): RunOutcome {
  return {
    exitCode: 0,
    signal: null,
    stdout: '',
    stderr: '',
    timedOut: false,
    oomKilled: false,
    outputLimitExceeded: false,
    ...extra,
  }
}

const out = (...parts: string[]) => parts.join('')
const result = (i: number, actual: string) => event(D, { i, actual })
const done = event(D, { done: true })

function interpret(
  raw: RawExecutionOutput,
  overrides: { cases?: Case[]; runKind?: 'sample_tests' | 'hidden_tests' | 'custom_stdin' } = {},
) {
  return interpretFunctionRun({
    raw,
    runnerId: 'fake',
    language: 'python',
    runKind: overrides.runKind ?? 'hidden_tests',
    delimiter: D,
    cases: overrides.cases ?? cases,
    runTimeoutMs: 5000,
  })
}

const ran = (stdout: string, extra: Partial<RunOutcome> = {}): RawExecutionOutput => ({
  run: run({ stdout, ...extra }),
  durationMs: 12,
})

describe('parseHarnessOutput', () => {
  it('separates the runner lines from what the candidate printed', () => {
    const parsed = parseHarnessOutput(
      out('before\n', result(0, '[0,1]'), 'middle\n', done, 'after'),
      D,
    )
    expect(parsed.events).toEqual([{ i: 0, actual: '[0,1]' }, { done: true }])
    expect(parsed.userStdout).toBe('before\nmiddle\nafter')
  })

  it('keeps the candidate output intact when it has no trailing newline before the marker', () => {
    // The runner starts every event with a newline, so "x" followed by an event reads as "x\n...".
    const parsed = parseHarnessOutput(out('x', result(0, '1')), D)
    expect(parsed.userStdout).toBe('x')
  })

  it('treats a line with another marker as ordinary output', () => {
    const fake = '\n__IP_ffffffffffffffff__{"i":0,"actual":"[0,1]"}\n'
    const parsed = parseHarnessOutput(fake, D)
    expect(parsed.events).toEqual([])
    expect(parsed.userStdout).toBe(fake)
  })

  it('ignores a line that is not valid JSON, such as one cut off by an output limit', () => {
    const parsed = parseHarnessOutput(`\n${D}{"i":0,"act\n`, D)
    expect(parsed.events).toEqual([])
    expect(parsed.userStdout).toBe('')
  })

  it('ignores JSON that is not an object', () => {
    expect(parseHarnessOutput(`\n${D}[1,2]\n\n${D}"x"\n`, D).events).toEqual([])
  })
})

describe('interpretFunctionRun', () => {
  it('accepts when every case matches', () => {
    const r = interpret(ran(out(result(0, '[0,1]'), result(1, '[1,2]'), result(2, '[2,3]'), done)))
    expect(r.verdict).toBe('Accepted')
    expect(r.testResults?.every((t) => t.passed)).toBe(true)
    expect(r).toMatchObject({
      runKind: 'hidden_tests',
      runnerId: 'fake',
      language: 'python',
      durationMs: 12,
    })
  })

  it('shows expected and actual for a failing sample and nothing for a failing hidden case', () => {
    const r = interpret(ran(out(result(0, '[0,1]'), result(1, '[9,9]'), result(2, '[0,0]'), done)))
    expect(r.verdict).toBe('Wrong Answer')
    expect(r.testResults).toEqual([
      { name: 'Sample 1', passed: true, hidden: false, expected: '[0,1]', actual: '[0,1]' },
      { name: 'Sample 2', passed: false, hidden: false, expected: '[1,2]', actual: '[9,9]' },
      { name: 'Hidden 1', passed: false, hidden: true },
    ])
    expect(JSON.stringify(r)).not.toContain('[2,3]')
    expect(JSON.stringify(r)).not.toContain('[0,0]')
  })

  it('passes a hidden case without exposing its answer', () => {
    const r = interpret(ran(out(result(0, '[0,1]'), result(1, '[1,2]'), result(2, '[2,3]'), done)))
    expect(r.testResults?.[2]).toEqual({ name: 'Hidden 1', passed: true, hidden: true })
  })

  it('reports an exception as a runtime error with its text, except for hidden cases', () => {
    const r = interpret(
      ran(
        out(
          result(0, '[0,1]'),
          event(D, { i: 1, error: 'IndexError: list index out of range (solution.py, line 3)' }),
          event(D, { i: 2, error: 'secret detail' }),
          done,
        ),
      ),
    )
    expect(r.verdict).toBe('Runtime Error')
    expect(r.testResults?.[1]).toMatchObject({
      passed: false,
      error: 'IndexError: list index out of range (solution.py, line 3)',
    })
    expect(r.testResults?.[2]).toEqual({ name: 'Hidden 1', passed: false, hidden: true })
  })

  it('keeps what the candidate printed and the runtime stderr', () => {
    const r = interpret(
      ran(out('debug 1\n', result(0, '[0,1]'), result(1, '[1,2]'), result(2, '[2,3]'), done), {
        stderr: 'warning: something\n',
      }),
    )
    expect(r.stdout).toBe('debug 1\n')
    expect(r.stderr).toBe('warning: something')
  })

  it('reports a timeout, and how far the run got', () => {
    const r = interpret(
      ran(result(0, '[0,1]'), { exitCode: null, signal: 'SIGKILL', timedOut: true }),
    )
    expect(r.verdict).toBe('TLE')
    expect(r.stderr).toContain('Time limit exceeded (5000 ms). 1 of 3 tests finished.')
    expect(r.testResults?.[1]).toMatchObject({ passed: false, error: 'not run' })
    expect(r.testResults?.[2]).toEqual({ name: 'Hidden 1', passed: false, hidden: true })
  })

  it('reports a crash that leaves the runner unfinished', () => {
    const r = interpret(
      ran(result(0, '[0,1]'), { exitCode: 139, signal: null, stderr: 'Segmentation fault\n' }),
    )
    expect(r.verdict).toBe('Runtime Error')
    expect(r.stderr).toContain('Segmentation fault')
    expect(r.stderr).toContain('The program exited with code 139. 1 of 3 tests finished.')
  })

  it('explains a program that exits early with success', () => {
    const r = interpret(ran(''))
    expect(r.verdict).toBe('Runtime Error')
    expect(r.stderr).toContain('ended before running every test')
  })

  it('names memory and output limits', () => {
    expect(
      interpret(ran('', { exitCode: null, signal: 'SIGKILL', oomKilled: true })).stderr,
    ).toContain('memory limit exceeded')
    expect(
      interpret(ran('', { exitCode: null, signal: 'SIGKILL', outputLimitExceeded: true })).stderr,
    ).toContain('printed too much output')
  })

  it('treats a fatal runner message as a runtime error', () => {
    const r = interpret(
      ran(out(event(D, { fatal: 'solution.py must define a function named two_sum' }))),
    )
    expect(r.verdict).toBe('Runtime Error')
    expect(r.stderr).toBe('solution.py must define a function named two_sum')
  })

  it('maps a compiler failure to a compile error', () => {
    const r = interpret({
      compile: { exitCode: 1, output: 'Solution.java:3: error: boom\n', timedOut: false },
      durationMs: 9,
    })
    expect(r.verdict).toBe('Compile Error')
    expect(r.compileOutput).toBe('Solution.java:3: error: boom')
    expect(r.testResults).toBeUndefined()
  })

  it('maps a compiler that ran out of time to a compile error', () => {
    const r = interpret({ compile: { exitCode: 0, output: '', timedOut: true }, durationMs: 9 })
    expect(r.verdict).toBe('Compile Error')
    expect(r.compileOutput).toContain('ran out of time')
  })

  it('maps a syntax error found by the runner to a compile error', () => {
    const r = interpret(
      ran(event(D, { compileError: "SyntaxError: '(' was never closed (solution.py, line 1)" })),
    )
    expect(r.verdict).toBe('Compile Error')
    expect(r.compileOutput).toContain('solution.py, line 1')
  })

  it('maps a JavaScript load-time SyntaxError to a compile error without stack frames', () => {
    const r = interpret(
      ran('', {
        exitCode: 1,
        stderr:
          "/box/submission/solution.js:3\n}\n^\n\nSyntaxError: Unexpected token '}'\n    at wrapSafe (node:internal/modules/cjs/loader:1288:20)\n",
      }),
    )
    expect(r.verdict).toBe('Compile Error')
    expect(r.compileOutput).toBe("solution.js:3\n}\n^\n\nSyntaxError: Unexpected token '}'")
  })

  it('does not mistake a SyntaxError printed after the runner started for a compile error', () => {
    const r = interpret(
      ran(out(result(0, '[0,1]')), { exitCode: 1, stderr: 'SyntaxError: in eval\n' }),
    )
    expect(r.verdict).toBe('Runtime Error')
  })

  it('shows the value of a custom run and passes it', () => {
    const custom: Case[] = [
      { index: 0, name: 'Custom input', hidden: false, args: [], expected: null },
    ]
    const r = interpret(ran(out(result(0, '[5]'), done)), {
      cases: custom,
      runKind: 'custom_stdin',
    })
    expect(r.verdict).toBe('ok')
    expect(r.testResults).toEqual([
      { name: 'Custom input', passed: true, hidden: false, actual: '[5]' },
    ])
  })

  it('reports an exception in a custom run as a runtime error', () => {
    const custom: Case[] = [
      { index: 0, name: 'Custom input', hidden: false, args: [], expected: null },
    ]
    const r = interpret(ran(out(event(D, { i: 0, error: 'boom' }), done)), {
      cases: custom,
      runKind: 'custom_stdin',
    })
    expect(r.verdict).toBe('Runtime Error')
  })

  it('cuts very long output', () => {
    const r = interpret(
      ran(
        out(
          'y'.repeat(MAX_OUTPUT_CHARS + 50),
          result(0, '[0,1]'),
          result(1, '[1,2]'),
          result(2, '[2,3]'),
          done,
        ),
      ),
    )
    expect(r.stdout.length).toBeLessThan(MAX_OUTPUT_CHARS + 50)
    expect(r.stdout.endsWith('[output truncated]')).toBe(true)
    expect(r.verdict).toBe('Accepted')
  })

  it('cuts a very long actual value, but still compares the whole of it', () => {
    const huge = `[${'7,'.repeat(5000)}7]`
    const same: Case[] = [{ index: 0, name: 'Sample 1', hidden: false, args: [], expected: huge }]
    expect(interpret(ran(out(result(0, huge), done)), { cases: same }).verdict).toBe('Accepted')
    const r = interpret(ran(out(result(0, `${huge}8`), done)), { cases: same })
    expect(r.verdict).toBe('Wrong Answer')
    const shown = r.testResults?.[0]
    expect(shown?.expected?.length).toBeLessThan(4100)
    expect(shown?.actual?.length).toBeLessThan(4100)
    expect(shown?.actual).toMatch(/more characters\)$/)
  })

  it('takes the first event when a case is reported twice', () => {
    const r = interpret(
      ran(
        out(result(0, '[0,1]'), result(0, '[9,9]'), result(1, '[1,2]'), result(2, '[2,3]'), done),
      ),
    )
    expect(r.verdict).toBe('Accepted')
  })

  it('throws when the sandbox gave neither a compile failure nor a run', () => {
    expect(() => interpret({ durationMs: 1 })).toThrow()
  })
})

describe('interpretScriptRun', () => {
  const info = { runnerId: 'fake', language: 'python', runTimeoutMs: 5000 }

  it('is ok for a clean exit', () => {
    const r = interpretScriptRun(ran('hello\n'), info)
    expect(r).toMatchObject({
      verdict: 'ok',
      stdout: 'hello\n',
      stderr: '',
      runKind: 'custom_stdin',
    })
  })

  it('is a runtime error for a non-zero exit, with stderr', () => {
    const r = interpretScriptRun(ran('', { exitCode: 1, stderr: 'Traceback...\n' }), info)
    expect(r.verdict).toBe('Runtime Error')
    expect(r.stderr).toBe('Traceback...\nThe program exited with code 1.')
  })

  it('is a TLE on timeout', () => {
    const r = interpretScriptRun(
      ran('', { exitCode: null, signal: 'SIGKILL', timedOut: true }),
      info,
    )
    expect(r.verdict).toBe('TLE')
    expect(r.stderr).toContain('Time limit exceeded (5000 ms)')
  })

  it('is a compile error when compilation failed', () => {
    const r = interpretScriptRun(
      { compile: { exitCode: 1, output: 'oops', timedOut: false }, durationMs: 1 },
      info,
    )
    expect(r).toMatchObject({ verdict: 'Compile Error', compileOutput: 'oops' })
  })
})

describe('text helpers', () => {
  it('removes sandbox paths and keeper noise', () => {
    expect(
      cleanSandboxText('/box/submission/a.py:1\nSandbox keeper received fatal signal 6\nok'),
    ).toBe('a.py:1\nok')
  })

  it('truncates only past the limit', () => {
    expect(truncateOutput('abc', 3)).toBe('abc')
    expect(truncateOutput('abcd', 3)).toBe('abc\n…[output truncated]')
  })
})
