// The cases of a function problem as the harness and the verdict logic need them.
import type { FunctionProblemSpec } from '@ip/shared'
import { canonicalize, type HarnessCase } from './harness'

/** A harness case plus the canonical expected value; `null` for a case with nothing to compare. */
export type SpecCase = HarnessCase & { expected: string | null }

/** The sample cases, and with `includeHidden` the hidden ones after them. */
export function testCases(spec: FunctionProblemSpec, includeHidden: boolean): SpecCase[] {
  const expectedOf = (value: unknown): string => canonicalize(spec.returns, value, spec.compare)
  const samples = spec.samples.map((c, i) => ({
    index: i,
    name: c.name ?? `Sample ${i + 1}`,
    hidden: false,
    args: c.args,
    expected: expectedOf(c.expected),
  }))
  if (!includeHidden) return samples
  return [
    ...samples,
    ...spec.hidden.map((c, i) => ({
      index: samples.length + i,
      name: `Hidden ${i + 1}`,
      hidden: true,
      args: c.args,
      expected: expectedOf(c.expected),
    })),
  ]
}

/** One case without an expected value, for the candidate's own input. */
export function customCase(args: unknown[]): SpecCase {
  return { index: 0, name: 'Custom input', hidden: false, args, expected: null }
}
