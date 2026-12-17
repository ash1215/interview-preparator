// Names and shapes shared by the LLD runners, the harness builder and the verdict logic.

/** One data file per run: the calls to make (tests) or the scenarios to run (stress). */
export const LLD_TESTS_FILE = 'ip_tests.txt'
export const LLD_STRESS_FILE = 'ip_stress.txt'

export type LldMode = 'tests' | 'stress'

/** What the verdict logic needs to know about one test: its steps and what each must return. */
export interface LldExpectedStep {
  call: string
  args: unknown[]
  /** Canonical JSON text of the required result; `null` when the step only makes the call. */
  expect: string | null
  throws: boolean
}

export interface LldExpectedTest {
  index: number
  name: string
  construct: unknown[]
  steps: LldExpectedStep[]
}

export interface LldExpectedScenario {
  index: number
  name: string
}

/** `park("KA-1", "car")`: a call as the candidate would write it, for messages. */
export function describeCall(call: string, args: readonly unknown[]): string {
  const text = args.map((a) => JSON.stringify(a)).join(', ')
  return `${call}(${text.length > 120 ? `${text.slice(0, 117)}...` : text})`
}
