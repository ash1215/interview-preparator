import { describe, expect, it } from 'vitest'
import {
  LldProblemSpecSchema,
  hasLldStress,
  hasLldTests,
  lldFacadeFile,
  lldSnakeCase,
} from '../src'

const base = {
  kind: 'lld',
  className: 'Garage',
  constructorParams: [{ name: 'size', type: 'int' }],
  methods: [
    { name: 'park', params: [{ name: 'car', type: 'string' }], returns: 'bool' },
    { name: 'clear', params: [], returns: 'void' },
  ],
  tests: [
    {
      name: 'parks one',
      construct: [2],
      steps: [{ call: 'park', args: ['a'], expect: true }],
    },
  ],
}

const parse = (overrides: Record<string, unknown> = {}) =>
  LldProblemSpecSchema.safeParse({ ...base, ...overrides })

const messages = (result: ReturnType<typeof parse>): string[] =>
  result.success ? [] : result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`)

describe('LldProblemSpecSchema', () => {
  it('accepts a small problem and fills in defaults', () => {
    const result = parse()
    expect(result.success).toBe(true)
    if (!result.success) return
    expect(result.data.tests[0]?.tier).toBe('core')
    expect(result.data.stress).toEqual([])
    expect(result.data.languages).toEqual(['java', 'python', 'typescript'])
  })

  it('rejects names that would not compile or are not identifiers', () => {
    expect(parse({ className: 'garage' }).success).toBe(false)
    const reserved = parse({
      methods: [{ name: 'delete', params: [], returns: 'void' }],
      tests: [{ name: 't', construct: [1], steps: [{ call: 'delete', args: [] }] }],
    })
    expect(messages(reserved).join()).toMatch(/reserved word/)
    expect(parse({ constructorParams: [{ name: 'from', type: 'int' }] }).success).toBe(false)
  })

  it('checks every call against the method it names', () => {
    const unknown = parse({
      tests: [{ name: 't', construct: [2], steps: [{ call: 'nope', args: [] }] }],
    })
    expect(messages(unknown).join()).toMatch(/no method named "nope"/)

    const arity = parse({
      tests: [{ name: 't', construct: [2], steps: [{ call: 'park', args: [], expect: true }] }],
    })
    expect(messages(arity).join()).toMatch(/expected 1 argument/)

    const type = parse({
      tests: [{ name: 't', construct: [2], steps: [{ call: 'park', args: [5], expect: true }] }],
    })
    expect(messages(type).join()).toMatch(/car:/)
  })

  it('checks constructor arguments and expected values', () => {
    const construct = parse({
      tests: [{ name: 't', construct: ['x'], steps: [{ call: 'park', args: ['a'] }] }],
    })
    expect(messages(construct).join()).toMatch(/size:/)
    const expected = parse({
      tests: [{ name: 't', construct: [1], steps: [{ call: 'park', args: ['a'], expect: 'yes' }] }],
    })
    expect(expected.success).toBe(false)
  })

  it('a void method has no expected value and a throwing step has none either', () => {
    const voidExpect = parse({
      tests: [{ name: 't', construct: [1], steps: [{ call: 'clear', args: [], expect: 1 }] }],
    })
    expect(messages(voidExpect).join()).toMatch(/returns nothing/)
    const throwing = parse({
      tests: [
        {
          name: 't',
          construct: [1],
          steps: [{ call: 'park', args: ['a'], throws: true, expect: true }],
        },
      ],
    })
    expect(messages(throwing).join()).toMatch(/throws has no expected value/)
    expect(
      parse({
        tests: [
          { name: 't', construct: [1], steps: [{ call: 'park', args: ['a'], throws: true }] },
        ],
      }).success,
    ).toBe(true)
  })

  it('wants unique method and test names', () => {
    expect(messages(parse({ methods: [base.methods[0], base.methods[0]] })).join()).toMatch(
      /method names must be unique/,
    )
    expect(messages(parse({ tests: [base.tests[0], base.tests[0]] })).join()).toMatch(
      /test names must be unique/,
    )
  })

  describe('stress scenarios', () => {
    const scenario = {
      name: 'many cars',
      construct: [3],
      threads: 8,
      rounds: 10,
      ops: [{ call: 'park', args: ['a'] }],
      resultCount: { value: false, times: 5 },
    }

    it('accepts a result count or a final check', () => {
      expect(parse({ stress: [scenario] }).success).toBe(true)
      const bare = { ...scenario, resultCount: undefined }
      expect(
        parse({ stress: [{ ...bare, final: [{ call: 'park', args: ['b'], expect: false }] }] })
          .success,
      ).toBe(true)
    })

    it('needs a rule to check', () => {
      const bare = { ...scenario, resultCount: undefined }
      expect(messages(parse({ stress: [bare] })).join()).toMatch(/needs a resultCount/)
    })

    it('checks the result value against the return type of the ops', () => {
      const wrong = parse({ stress: [{ ...scenario, resultCount: { value: 7, times: 1 } }] })
      expect(messages(wrong).join()).toMatch(/must match the return type/)
    })

    it('limits threads and rounds, and needs a language with threads', () => {
      expect(parse({ stress: [{ ...scenario, threads: 1 }] }).success).toBe(false)
      expect(parse({ stress: [{ ...scenario, threads: 65 }] }).success).toBe(false)
      expect(parse({ stress: [{ ...scenario, rounds: 1001 }] }).success).toBe(false)
      const tsOnly = parse({ stress: [scenario], languages: ['typescript'] })
      expect(messages(tsOnly).join()).toMatch(/java or python/)
    })
  })
})

describe('names', () => {
  it('turns class names into Python module names', () => {
    expect(lldSnakeCase('ParkingLot')).toBe('parking_lot')
    expect(lldSnakeCase('LRUCache')).toBe('lru_cache')
    expect(lldSnakeCase('Bank')).toBe('bank')
  })

  it('names the facade file for each language', () => {
    const spec = { className: 'ParkingLot' }
    expect(lldFacadeFile(spec, 'java')).toBe('ParkingLot.java')
    expect(lldFacadeFile(spec, 'python')).toBe('parking_lot.py')
    expect(lldFacadeFile(spec, 'typescript')).toBe('ParkingLot.ts')
  })

  it('knows which languages have tests and which have threads', () => {
    expect(['java', 'python', 'typescript'].every(hasLldTests)).toBe(true)
    expect(hasLldTests('go')).toBe(false)
    expect(hasLldStress('java')).toBe(true)
    expect(hasLldStress('typescript')).toBe(false)
  })
})
