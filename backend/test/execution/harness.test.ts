import { describe, expect, it } from 'vitest'
import type { VirtualFile } from '@ip/shared'
import {
  CASES_FILE,
  HARNESS_LANGUAGES,
  HarnessError,
  SOLUTION_FILE,
  buildFunctionHarness,
  canonicalize,
  encodeCasesFile,
  fill,
  newDelimiter,
  snakeCase,
  starterFor,
  starterFilesFor,
  upperFirst,
} from '../../src/execution/harness'
import { FIXTURES, mixed, twoSum } from './fixtures/functionProblems'

describe('canonicalize', () => {
  it('prints compact JSON and keeps order in exact mode', () => {
    expect(canonicalize('int[]', [3, 1, 2], 'exact')).toBe('[3,1,2]')
    expect(canonicalize('string', 'a"b\\c', 'exact')).toBe('"a\\"b\\\\c"')
    expect(canonicalize('bool', true, 'exact')).toBe('true')
    expect(canonicalize('int[][]', [[2], [1]], 'exact')).toBe('[[2],[1]]')
  })

  it('sorts flat lists numerically or by code unit when order does not matter', () => {
    expect(canonicalize('int[]', [10, 9, -1], 'unordered')).toBe('[-1,9,10]')
    expect(canonicalize('string[]', ['b', 'B', 'a'], 'unordered')).toBe('["B","a","b"]')
  })

  it('sorts rows for unordered and the cells too for unordered_deep', () => {
    expect(
      canonicalize(
        'int[][]',
        [
          [2, 1],
          [1, 3],
        ],
        'unordered',
      ),
    ).toBe('[[1,3],[2,1]]')
    expect(
      canonicalize(
        'int[][]',
        [
          [2, 1],
          [1, 3],
        ],
        'unordered_deep',
      ),
    ).toBe('[[1,2],[1,3]]')
  })

  it('leaves scalars alone whatever the mode', () => {
    expect(canonicalize('int', 5, 'unordered_deep')).toBe('5')
  })

  it('does not change its input', () => {
    const rows = [[2, 1], [1]]
    canonicalize('int[][]', rows, 'unordered_deep')
    expect(rows).toEqual([[2, 1], [1]])
  })
})

describe('helpers', () => {
  it('encodes one case per line', () => {
    expect(
      encodeCasesFile([
        { index: 0, name: 'a', hidden: false, args: [1, 'x'] },
        { index: 7, name: 'b', hidden: true, args: [[1, 2]] },
      ]),
    ).toBe('0\t[1,"x"]\n7\t[[1,2]]\n')
  })

  it('makes a fresh marker each time', () => {
    const a = newDelimiter()
    expect(a).toMatch(/^__IP_[0-9a-f]{16}__$/)
    expect(newDelimiter()).not.toBe(a)
  })

  it('converts names', () => {
    expect(snakeCase('twoSum')).toBe('two_sum')
    expect(snakeCase('numIslands2D')).toBe('num_islands2_d')
    expect(snakeCase('lengthOfLIS')).toBe('length_of_lis')
    expect(snakeCase('mergeKSortedArrays')).toBe('merge_k_sorted_arrays')
    expect(snakeCase('isValid')).toBe('is_valid')
    expect(upperFirst('twoSum')).toBe('TwoSum')
  })

  it('fills markers and refuses leftovers', () => {
    expect(fill('a @@X@@ b @@X@@', { X: '1' })).toBe('a 1 b 1')
    expect(() => fill('a @@Y@@', { X: '1' })).toThrow()
  })
})

describe('buildFunctionHarness', () => {
  const cases = [{ index: 0, name: 'Sample 1', hidden: false, args: [[2, 7], 9] }]
  const build = (language: (typeof HARNESS_LANGUAGES)[number], files = filesFor(language)) =>
    buildFunctionHarness({
      spec: twoSum.spec,
      language,
      files,
      cases,
      delimiter: '__IP_0123456789abcdef__',
    })
  const filesFor = (language: (typeof HARNESS_LANGUAGES)[number]): Record<string, VirtualFile> => ({
    [SOLUTION_FILE[language]]: { language, content: twoSum.solutions[language] },
  })

  it('names the entry point first, with the cases file last', () => {
    expect(build('python').files.map((f) => f.name)).toEqual([
      '__runner__.py',
      'solution.py',
      CASES_FILE,
    ])
    expect(build('java').files.map((f) => f.name)).toEqual([
      'Main.java',
      'Solution.java',
      CASES_FILE,
    ])
    expect(build('go').files.map((f) => f.name)).toEqual([
      'ip_runner.go',
      'solution.go',
      CASES_FILE,
    ])
    expect(build('javascript').files.map((f) => f.name)).toEqual(['solution.js', CASES_FILE])
    expect(build('typescript').files.map((f) => f.name)).toEqual(['solution.ts', CASES_FILE])
    expect(build('cpp').files.map((f) => f.name)).toEqual(['solution.cpp', CASES_FILE])
  })

  it('writes the cases file', () => {
    for (const language of HARNESS_LANGUAGES) {
      const file = build(language).files.find((f) => f.name === CASES_FILE)
      expect(file?.content).toBe('0\t[[2,7],9]\n')
    }
  })

  it('keeps the candidate code at the top of single-file layouts, so line numbers stay theirs', () => {
    for (const language of ['javascript', 'typescript', 'cpp'] as const) {
      const entry = build(language).files[0]
      expect(entry?.content.startsWith(twoSum.solutions[language])).toBe(true)
    }
  })

  it('never puts expected values anywhere', () => {
    const everything = HARNESS_LANGUAGES.flatMap((l) => build(l).files)
      .map((f) => f.content)
      .join('\n')
    // twoSum's expected answers for the first sample are [0,1]; the cases file holds arguments only.
    expect(everything).not.toContain('"expected"')
    expect(everything).not.toContain('[0,1]')
  })

  it('uses a different runner text per delimiter', () => {
    const a = build('python').files[0]?.content
    const b = buildFunctionHarness({
      spec: twoSum.spec,
      language: 'python',
      files: filesFor('python'),
      cases,
      delimiter: '__IP_fedcba9876543210__',
    }).files[0]?.content
    expect(a).toContain('__IP_0123456789abcdef__')
    expect(b).toContain('__IP_fedcba9876543210__')
  })

  it('asks for the solution file when it is missing', () => {
    expect(() => build('python', {})).toThrow(HarnessError)
    expect(() => build('java', {})).toThrow(/Solution\.java/)
  })

  it('refuses a workspace file that would clash with the runner', () => {
    expect(() =>
      build('python', {
        ...filesFor('python'),
        '__runner__.py': { language: 'python', content: '' },
      }),
    ).toThrow(/test runner/)
    expect(() =>
      build('java', { ...filesFor('java'), 'cases.txt': { language: 'text', content: '' } }),
    ).toThrow(/test runner/)
  })

  it('passes other workspace files along', () => {
    const files = {
      ...filesFor('python'),
      'helpers.py': { language: 'python', content: 'X = 1\n' },
    }
    expect(build('python', files).files.map((f) => f.name)).toContain('helpers.py')
  })

  it('declares every parameter of a spec with all types', () => {
    for (const language of HARNESS_LANGUAGES) {
      const built = buildFunctionHarness({
        spec: mixed.spec,
        language,
        files: { [SOLUTION_FILE[language]]: { language, content: mixed.solutions[language] } },
        cases: [],
        delimiter: newDelimiter(),
      })
      expect(built.files.length).toBeGreaterThan(1)
    }
  })
})

describe('starters', () => {
  it('names the function and its parameters in every language', () => {
    for (const fixture of FIXTURES) {
      const starters = starterFilesFor(fixture.spec)
      expect(Object.keys(starters).sort()).toEqual([
        'cpp',
        'go',
        'java',
        'javascript',
        'python',
        'rust',
        'typescript',
      ])
      for (const [language, files] of Object.entries(starters)) {
        expect(files).toHaveLength(1)
        const content = files[0]?.content ?? ''
        const name =
          language === 'python' || language === 'rust'
            ? snakeCase(fixture.spec.function)
            : fixture.spec.function
        expect(content).toContain(name)
      }
    }
  })

  it('puts each starter where the harness looks for the solution', () => {
    for (const language of HARNESS_LANGUAGES) {
      expect(starterFor(twoSum.spec, language).path).toBe(SOLUTION_FILE[language])
    }
  })

  it('writes typed Python and Java signatures', () => {
    expect(starterFor(twoSum.spec, 'python').content).toContain(
      'def two_sum(nums: List[int], target: int) -> List[int]:',
    )
    expect(starterFor(twoSum.spec, 'java').content).toContain(
      'public int[] twoSum(int[] nums, int target)',
    )
    expect(starterFor(twoSum.spec, 'cpp').content).toContain(
      'vector<int> twoSum(vector<int>& nums, int target)',
    )
    expect(starterFor(twoSum.spec, 'go').content).toContain(
      'func twoSum(nums []int, target int) []int',
    )
  })
})
