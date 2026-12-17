// A small design problem for tests: a counter with a cap. It has core and extended tests and one
// stress scenario, so every path of the LLD harness can be driven without a sandbox.
import { LldProblemSpecSchema, type LldProblemSpec } from '@ip/shared'
import type { Facade, FacadeFactory } from '../support/simulateLld'

export const counterSpec: LldProblemSpec = LldProblemSpecSchema.parse({
  kind: 'lld',
  className: 'CappedCounter',
  constructorParams: [{ name: 'cap', type: 'int' }],
  methods: [
    {
      name: 'add',
      params: [{ name: 'by', type: 'int' }],
      returns: 'int',
      doc: 'adds up to the cap',
    },
    { name: 'value', params: [], returns: 'int' },
    { name: 'reset', params: [], returns: 'void' },
    { name: 'fail', params: [], returns: 'int' },
  ],
  tests: [
    {
      name: 'Adds',
      tier: 'core',
      construct: [10],
      steps: [
        { call: 'add', args: [3], expect: 3 },
        { call: 'add', args: [4], expect: 7 },
        { call: 'value', args: [], expect: 7 },
      ],
    },
    {
      name: 'Stops at the cap',
      tier: 'core',
      construct: [5],
      steps: [
        { call: 'add', args: [4], expect: 4 },
        { call: 'add', args: [4], expect: 5 },
      ],
    },
    {
      name: 'Reset and a failing call',
      tier: 'extended',
      construct: [5],
      steps: [
        { call: 'add', args: [2], expect: 2 },
        { call: 'reset', args: [] },
        { call: 'value', args: [], expect: 0 },
        { call: 'fail', args: [], throws: true },
      ],
    },
  ],
  stress: [
    {
      name: 'Many adders',
      construct: [1000],
      threads: 8,
      rounds: 5,
      iterations: 10,
      ops: [{ call: 'add', args: [1] }],
      final: [{ call: 'value', args: [], expect: 80 }],
    },
  ],
  languages: ['java', 'python', 'typescript'],
})

/** A correct implementation, in JavaScript, for the simulated sandbox. */
export const goodCounter: FacadeFactory = ([cap]) => {
  let total = 0
  const facade: Facade = {
    add: ((by: number) => (total = Math.min(cap as number, total + by))) as Facade[string],
    value: (() => total) as Facade[string],
    reset: (() => {
      total = 0
    }) as Facade[string],
    fail: (() => {
      throw new Error('nope')
    }) as Facade[string],
  }
  return facade
}
