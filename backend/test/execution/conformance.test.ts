// Runs every fixture solution in every harness language through a real Piston sandbox and checks
// that all cases are accepted. It needs the sandbox, so it only runs when `IP_TEST_PISTON_URL`
// is set (for example `IP_TEST_PISTON_URL=http://127.0.0.1:5003 npm test -w @ip/backend`).
import { describe, expect, it } from 'vitest'
import { runSolution } from '../../src/execution/functionRun'
import { HARNESS_LANGUAGES, starterFor, type HarnessLanguage } from '../../src/execution/harness'
import { PistonRunner } from '../../src/execution/pistonRunner'
import { FIXTURES, twoSum, type FunctionFixture } from './fixtures/functionProblems'

const url = process.env.IP_TEST_PISTON_URL

function runCandidate(
  runner: PistonRunner,
  fixture: FunctionFixture,
  language: HarnessLanguage,
  code: string,
) {
  return runSolution(runner, fixture.spec, language, code)
}

describe.skipIf(!url)('function harness against a real sandbox', () => {
  const runner = new PistonRunner({ baseUrl: url ?? '' })

  describe('reference solutions', () => {
    for (const fixture of FIXTURES) {
      for (const language of HARNESS_LANGUAGES) {
        it(`${fixture.name} in ${language}`, { timeout: 60_000 }, async () => {
          const result = await runCandidate(runner, fixture, language, fixture.solutions[language])
          expect(result.compileOutput ?? '').toBe('')
          expect(result.stderr).toBe('')
          expect(result.testResults?.every((t) => t.passed)).toBe(true)
          expect(result.verdict).toBe('Accepted')
        })
      }
    }
  })

  describe('untouched starters', () => {
    // A starter must compile and run, and be wrong, in every language.
    for (const fixture of FIXTURES) {
      for (const language of HARNESS_LANGUAGES) {
        it(`${fixture.name} in ${language}`, { timeout: 60_000 }, async () => {
          const starter = starterFor(fixture.spec, language)
          const result = await runCandidate(runner, fixture, language, starter.content)
          expect(result.compileOutput ?? '').toBe('')
          expect(result.verdict).toBe('Wrong Answer')
        })
      }
    }
  })

  describe('what goes wrong', () => {
    const attempt = (language: HarnessLanguage, code: string) =>
      runCandidate(runner, twoSum, language, code)

    it(
      'reports a wrong answer with the printed debug output kept',
      { timeout: 30_000 },
      async () => {
        const r = await attempt(
          'python',
          'def two_sum(nums, target):\n    print("debug", target)\n    return [0, 0]\n',
        )
        expect(r.verdict).toBe('Wrong Answer')
        expect(r.stdout).toContain('debug 9')
        expect(r.testResults?.[0]).toMatchObject({ expected: '[0,1]', actual: '[0,0]' })
        expect(r.testResults?.[2]).toEqual({ name: 'Hidden 1', passed: false, hidden: true })
      },
    )

    it('names the line of a Python exception', { timeout: 30_000 }, async () => {
      const r = await attempt('python', 'def two_sum(nums, target):\n    return nums[10]\n')
      expect(r.verdict).toBe('Runtime Error')
      expect(r.testResults?.[0]?.error).toBe(
        'IndexError: list index out of range (solution.py, line 2)',
      )
    })

    it('names the line of a Java exception', { timeout: 30_000 }, async () => {
      const r = await attempt(
        'java',
        'class Solution {\n    public int[] twoSum(int[] nums, int target) {\n        return new int[] {nums[10]};\n    }\n}\n',
      )
      expect(r.verdict).toBe('Runtime Error')
      expect(r.testResults?.[0]?.error).toContain('(Solution.java, line 3)')
    })

    it('names the line of a Go panic', { timeout: 30_000 }, async () => {
      const r = await attempt(
        'go',
        'package main\n\nfunc twoSum(nums []int, target int) []int {\n\treturn []int{nums[10]}\n}\n',
      )
      expect(r.verdict).toBe('Runtime Error')
      expect(r.testResults?.[0]?.error).toContain('(solution.go, line 4)')
    })

    it('reports a C++ exception', { timeout: 30_000 }, async () => {
      const r = await attempt(
        'cpp',
        '#include <bits/stdc++.h>\nusing namespace std;\nclass Solution {\npublic:\n    vector<int> twoSum(vector<int>& nums, int target) {\n        return {nums.at(10)};\n    }\n};\n',
      )
      expect(r.verdict).toBe('Runtime Error')
      expect(r.testResults?.[0]?.error).toContain('exception')
    })

    it('reports a compile error with the compiler message', { timeout: 30_000 }, async () => {
      const java = await attempt(
        'java',
        'class Solution {\n    public int[] twoSum(int[] nums, int target) {\n        return 1;\n    }\n}\n',
      )
      expect(java.verdict).toBe('Compile Error')
      expect(java.compileOutput).toContain('Solution.java:3: error')

      const ts = await attempt(
        'typescript',
        'function twoSum(nums: number[], target: number): number[] {\n  return "x"\n}\n',
      )
      expect(ts.verdict).toBe('Compile Error')
      expect(ts.compileOutput).toContain('solution.ts(2,3)')

      const py = await attempt('python', 'def two_sum(nums, target:\n    return []\n')
      expect(py.verdict).toBe('Compile Error')
      expect(py.compileOutput).toContain('solution.py, line 1')

      const js = await attempt('javascript', 'function twoSum(nums, target) {\n  return [\n}\n')
      expect(js.verdict).toBe('Compile Error')
      expect(js.compileOutput).toContain('SyntaxError')
      expect(js.compileOutput).not.toContain('/box/')
    })

    it('stops an endless loop', { timeout: 30_000 }, async () => {
      const r = await attempt(
        'python',
        'def two_sum(nums, target):\n    while True:\n        pass\n',
      )
      expect(r.verdict).toBe('TLE')
      expect(r.stderr).toContain('Time limit exceeded')
    })

    it('stops a program that floods the output', { timeout: 30_000 }, async () => {
      const r = await attempt(
        'python',
        'def two_sum(nums, target):\n    while True:\n        print("x" * 1000)\n',
      )
      expect(r.verdict).toBe('Runtime Error')
      expect(r.stderr).toContain('too much output')
      expect(r.stdout.length).toBeLessThanOrEqual(64 * 1024 + 20)
    })

    it('allows a recursion deeper than the Python default', { timeout: 30_000 }, async () => {
      const r = await attempt(
        'python',
        'def depth(n):\n    return 0 if n == 0 else 1 + depth(n - 1)\n\ndef two_sum(nums, target):\n    d = depth(5000)\n    return [i for i in range(len(nums)) if False] or [0, 1]\n',
      )
      expect(r.testResults?.[0]?.error ?? '').not.toContain('RecursionError')
    })

    it('contains a fork bomb and stays usable afterwards', { timeout: 60_000 }, async () => {
      const bomb = await attempt(
        'python',
        'import os\ndef two_sum(nums, target):\n    while True:\n        os.fork()\n',
      )
      expect(['Runtime Error', 'TLE']).toContain(bomb.verdict)
      // The sandbox is not wedged: the next run is judged as usual.
      const next = await attempt('python', twoSum.solutions.python)
      expect(next.verdict).toBe('Accepted')
    })

    it('notices a program that exits early', { timeout: 30_000 }, async () => {
      const r = await attempt('python', 'import sys\ndef two_sum(nums, target):\n    sys.exit(0)\n')
      expect(r.verdict).toBe('Runtime Error')
      expect(r.stderr).toContain('ended before running every test')
    })

    it(
      'does not let a candidate forge a pass by printing a result line',
      { timeout: 30_000 },
      async () => {
        const r = await attempt(
          'python',
          'def two_sum(nums, target):\n    print("\\n__IP_0000000000000000__" + \'{"i":0,"actual":"[0,1]"}\')\n    return [0, 0]\n',
        )
        expect(r.verdict).toBe('Wrong Answer')
      },
    )
  })
})
