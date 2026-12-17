import { describe, expect, it } from 'vitest'
import { ExecuteRequestSchema, FunctionProblemSpecSchema, checkValue } from '../src'

const base = {
  kind: 'function',
  function: 'twoSum',
  params: [
    { name: 'nums', type: 'int[]' },
    { name: 'target', type: 'int' },
  ],
  returns: 'int[]',
  samples: [{ args: [[2, 7, 11, 15], 9], expected: [0, 1] }],
}

describe('checkValue', () => {
  it('accepts values of the declared type', () => {
    expect(checkValue('int', 5)).toBeNull()
    expect(checkValue('bool', false)).toBeNull()
    expect(checkValue('string', 'a b')).toBeNull()
    expect(checkValue('int[]', [1, -2])).toBeNull()
    expect(checkValue('string[]', ['a', ''])).toBeNull()
    expect(checkValue('int[][]', [[1], []])).toBeNull()
  })

  it('rejects wrong types, fractions, out-of-range ints and non-ASCII text', () => {
    expect(checkValue('int', 1.5)).not.toBeNull()
    expect(checkValue('int', 2 ** 31)).not.toBeNull()
    expect(checkValue('int', '1')).not.toBeNull()
    expect(checkValue('bool', 0)).not.toBeNull()
    expect(checkValue('string', 'caf\u00e9')).not.toBeNull()
    expect(checkValue('string', 'line\nbreak')).not.toBeNull()
    expect(checkValue('int[]', [1, 'x'])).toContain('item 1')
    expect(checkValue('int[][]', [[1], [2.5]])).toContain('row 1')
    expect(checkValue('int[][]', [1])).not.toBeNull()
  })
})

describe('FunctionProblemSpecSchema', () => {
  it('parses a valid spec and fills defaults', () => {
    const spec = FunctionProblemSpecSchema.parse(base)
    expect(spec.compare).toBe('exact')
    expect(spec.hidden).toEqual([])
  })

  it('checks every case against the signature', () => {
    const wrongArity = { ...base, samples: [{ args: [[1]], expected: [0] }] }
    expect(FunctionProblemSpecSchema.safeParse(wrongArity).success).toBe(false)
    const wrongArg = { ...base, samples: [{ args: [['a'], 9], expected: [0] }] }
    expect(FunctionProblemSpecSchema.safeParse(wrongArg).success).toBe(false)
    const wrongExpected = { ...base, samples: [{ args: [[1], 9], expected: 3 }] }
    expect(FunctionProblemSpecSchema.safeParse(wrongExpected).success).toBe(false)
    const hiddenBad = { ...base, hidden: [{ args: [[1], 1.5], expected: [0] }] }
    expect(FunctionProblemSpecSchema.safeParse(hiddenBad).success).toBe(false)
  })

  it('needs at least one sample and unique, well-formed names', () => {
    expect(FunctionProblemSpecSchema.safeParse({ ...base, samples: [] }).success).toBe(false)
    expect(FunctionProblemSpecSchema.safeParse({ ...base, function: 'Two_Sum' }).success).toBe(
      false,
    )
    const dup = {
      ...base,
      params: [
        { name: 'a', type: 'int' },
        { name: 'a', type: 'int' },
      ],
      samples: [{ args: [1, 2], expected: [0] }],
    }
    expect(FunctionProblemSpecSchema.safeParse(dup).success).toBe(false)
  })

  it('allows unordered comparison only for list results', () => {
    expect(FunctionProblemSpecSchema.safeParse({ ...base, compare: 'unordered' }).success).toBe(
      true,
    )
    const scalar = {
      ...base,
      returns: 'int',
      compare: 'unordered',
      samples: [{ args: [[1], 1], expected: 1 }],
    }
    expect(FunctionProblemSpecSchema.safeParse(scalar).success).toBe(false)
    expect(
      FunctionProblemSpecSchema.safeParse({ ...base, compare: 'unordered_deep' }).success,
    ).toBe(false)
  })
})

describe('ExecuteRequestSchema', () => {
  it('accepts the four run kinds and rejects others', () => {
    for (const runKind of ['custom_stdin', 'sample_tests', 'hidden_tests', 'concurrency_stress']) {
      expect(ExecuteRequestSchema.safeParse({ runKind }).success).toBe(true)
    }
    expect(ExecuteRequestSchema.safeParse({ runKind: 'race_everything' }).success).toBe(false)
    expect(
      ExecuteRequestSchema.safeParse({ runKind: 'custom_stdin', customInput: 'x'.repeat(20_001) })
        .success,
    ).toBe(false)
  })
})
