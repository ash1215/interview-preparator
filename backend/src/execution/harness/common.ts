// Shared pieces of the function-problem harness (PLAN P6.5, DESIGN §8.2).
//
// How a run works: the backend writes the candidate's files, a small runner in the candidate's
// language, and `cases.txt` (one line per case: `<index>\t<arguments as JSON>`). The runner calls
// the function once per case and prints the result in a canonical JSON form behind a random
// per-run marker. The backend compares that text with the expected value, so expected answers
// (hidden ones included) never enter the sandbox.
import { randomBytes } from 'node:crypto'
import type { CompareMode, SpecType, SupportedLanguage } from '@ip/shared'

export const CASES_FILE = 'cases.txt'

/** Languages that have a harness. Rust is not covered yet (PLAN P6.5). */
export const HARNESS_LANGUAGES = [
  'python',
  'typescript',
  'javascript',
  'java',
  'cpp',
  'go',
] as const satisfies readonly SupportedLanguage[]
export type HarnessLanguage = (typeof HARNESS_LANGUAGES)[number]

export function hasHarness(language: string): language is HarnessLanguage {
  return (HARNESS_LANGUAGES as readonly string[]).includes(language)
}

export interface HarnessCase {
  /** Position in `cases.txt`; the runner echoes it back. */
  index: number
  name: string
  hidden: boolean
  args: unknown[]
}

export function encodeCasesFile(cases: readonly HarnessCase[]): string {
  return cases.map((c) => `${c.index}\t${JSON.stringify(c.args)}\n`).join('')
}

/** A fresh marker for one run. Candidate output cannot contain it unless it was read from the runner. */
export function newDelimiter(): string {
  return `__IP_${randomBytes(8).toString('hex')}__`
}

// ── Canonical form ───────────────────────────────────────────────────────────

const byCodeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/**
 * The text every runner prints for a value of `type`: compact JSON, with list order normalised
 * when `mode` says order does not matter. The runners implement exactly this.
 */
export function canonicalize(type: SpecType, value: unknown, mode: CompareMode): string {
  if (mode === 'exact' || !type.endsWith('[]')) return JSON.stringify(value)
  const items = [...(value as unknown[])]
  if (type === 'int[][]') {
    const rows = (value as number[][]).map((row) =>
      mode === 'unordered_deep' ? [...row].sort((a, b) => a - b) : row,
    )
    return JSON.stringify(rows.sort((a, b) => byCodeUnits(JSON.stringify(a), JSON.stringify(b))))
  }
  if (type === 'int[]') return JSON.stringify((items as number[]).sort((a, b) => a - b))
  return JSON.stringify((items as string[]).sort(byCodeUnits))
}

// ── Names ────────────────────────────────────────────────────────────────────

/** `twoSum` -> `two_sum`, `lengthOfLIS` -> `length_of_lis`, `mergeKSortedArrays` -> `merge_k_sorted_arrays`. */
export function snakeCase(name: string): string {
  return name
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
}

export function upperFirst(name: string): string {
  return name.charAt(0).toUpperCase() + name.slice(1)
}

/** Replaces `@@KEY@@` markers; throws if a marker is left over, so a typo cannot ship. */
export function fill(template: string, values: Readonly<Record<string, string>>): string {
  let out = template
  for (const [key, value] of Object.entries(values)) out = out.split(`@@${key}@@`).join(value)
  const left = /@@[A-Z_]+@@/.exec(out)
  if (left) throw new Error(`template marker ${left[0]} was not filled`)
  return out
}
