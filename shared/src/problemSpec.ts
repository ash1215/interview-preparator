// Function-style coding problems (PLAN P6.5, DESIGN §8.2). A problem is a typed signature plus
// JSON test cases; the harness builder turns it into a runner for each language, and the starter
// code is generated from the same signature, so one spec serves every language.
import { z } from 'zod'
import { SupportedLanguageSchema } from './rounds'
import { WorkspacePatchSchema } from './workspace'

/** Types a signature may use. Small on purpose: every language needs a parser and a printer. */
export const SPEC_TYPES = ['int', 'bool', 'string', 'int[]', 'string[]', 'int[][]'] as const
export const SpecTypeSchema = z.enum(SPEC_TYPES)
export type SpecType = z.infer<typeof SpecTypeSchema>

/** How the harness compares the returned value with the expected one. */
export const COMPARE_MODES = ['exact', 'unordered', 'unordered_deep'] as const
export const CompareModeSchema = z.enum(COMPARE_MODES)
export type CompareMode = z.infer<typeof CompareModeSchema>

const INT_MIN = -(2 ** 31)
const INT_MAX = 2 ** 31 - 1

/** Printable ASCII only: the same text must round-trip through every language unchanged. */
const PRINTABLE_ASCII = /^[\x20-\x7e]*$/

/** `null` when `value` is a valid `type`, otherwise a short reason. */
export function checkValue(type: SpecType, value: unknown): string | null {
  switch (type) {
    case 'int':
      return typeof value === 'number' &&
        Number.isInteger(value) &&
        value >= INT_MIN &&
        value <= INT_MAX
        ? null
        : 'expected a 32-bit integer'
    case 'bool':
      return typeof value === 'boolean' ? null : 'expected true or false'
    case 'string':
      return typeof value === 'string' && PRINTABLE_ASCII.test(value)
        ? null
        : 'expected a string of printable ASCII characters'
    case 'int[]':
      return checkList('int', value)
    case 'string[]':
      return checkList('string', value)
    case 'int[][]':
      return Array.isArray(value)
        ? (value
            .map((row, i) => {
              const problem = checkList('int', row)
              return problem === null ? null : `row ${i}: ${problem}`
            })
            .find((p) => p !== null) ?? null)
        : 'expected a list of lists of integers'
  }
}

function checkList(element: 'int' | 'string', value: unknown): string | null {
  if (!Array.isArray(value))
    return `expected a list of ${element === 'int' ? 'integers' : 'strings'}`
  for (let i = 0; i < value.length; i += 1) {
    const problem = checkValue(element, value[i])
    if (problem !== null) return `item ${i}: ${problem}`
  }
  return null
}

const IDENTIFIER = /^[a-z][a-zA-Z0-9]{0,39}$/

export const SpecParamSchema = z.object({
  name: z.string().regex(IDENTIFIER, 'camelCase identifier'),
  type: SpecTypeSchema,
})
export type SpecParam = z.infer<typeof SpecParamSchema>

export const SpecCaseSchema = z.object({
  /** Shown in results. Hidden cases show only this and pass/fail. */
  name: z
    .string()
    .regex(/^[ -~]{1,60}$/)
    .optional(),
  args: z.array(z.unknown()),
  expected: z.unknown(),
})
export type SpecCase = z.infer<typeof SpecCaseSchema>

export const MAX_SAMPLE_CASES = 10
export const MAX_HIDDEN_CASES = 60
/** Total JSON size of one case's arguments, so a hidden case cannot bloat the data file. */
export const MAX_CASE_JSON_CHARS = 400_000

export const FunctionProblemSpecSchema = z
  .object({
    kind: z.literal('function'),
    /** camelCase; Python uses the snake_case form. */
    function: z.string().regex(IDENTIFIER, 'camelCase identifier'),
    params: z.array(SpecParamSchema).min(1).max(6),
    returns: SpecTypeSchema,
    compare: CompareModeSchema.default('exact'),
    samples: z.array(SpecCaseSchema).min(1).max(MAX_SAMPLE_CASES),
    hidden: z.array(SpecCaseSchema).max(MAX_HIDDEN_CASES).default([]),
  })
  .superRefine((spec, ctx) => {
    const names = spec.params.map((p) => p.name)
    if (new Set(names).size !== names.length) {
      ctx.addIssue({ code: 'custom', path: ['params'], message: 'parameter names must be unique' })
    }
    if (spec.compare !== 'exact' && !spec.returns.endsWith('[]')) {
      ctx.addIssue({
        code: 'custom',
        path: ['compare'],
        message: 'only list results can be compared without order',
      })
    }
    if (spec.compare === 'unordered_deep' && spec.returns !== 'int[][]') {
      ctx.addIssue({
        code: 'custom',
        path: ['compare'],
        message: 'unordered_deep needs an int[][] result',
      })
    }
    for (const group of ['samples', 'hidden'] as const) {
      spec[group].forEach((testCase, index) => {
        const where = [group, index]
        if (testCase.args.length !== spec.params.length) {
          ctx.addIssue({
            code: 'custom',
            path: [...where, 'args'],
            message: `expected ${spec.params.length} arguments`,
          })
          return
        }
        spec.params.forEach((param, i) => {
          const problem = checkValue(param.type, testCase.args[i])
          if (problem) {
            ctx.addIssue({
              code: 'custom',
              path: [...where, 'args', i],
              message: `${param.name}: ${problem}`,
            })
          }
        })
        const expectedProblem = checkValue(spec.returns, testCase.expected)
        if (expectedProblem) {
          ctx.addIssue({
            code: 'custom',
            path: [...where, 'expected'],
            message: expectedProblem,
          })
        }
        if (JSON.stringify(testCase.args).length > MAX_CASE_JSON_CHARS) {
          ctx.addIssue({ code: 'custom', path: [...where, 'args'], message: 'case is too large' })
        }
      })
    }
  })
export type FunctionProblemSpec = z.infer<typeof FunctionProblemSpecSchema>

// ── Running code ─────────────────────────────────────────────────────────────

export const MAX_CUSTOM_INPUT_CHARS = 20_000

/** `POST /interviews/:id/execute` body. */
export const ExecuteRequestSchema = z.object({
  runKind: z.enum(['custom_stdin', 'sample_tests', 'hidden_tests', 'concurrency_stress']),
  /**
   * Function problems: a JSON array of arguments, for example `[[2,7,11,15], 9]`.
   * Problems without a signature: text sent to the program's standard input.
   */
  customInput: z.string().max(MAX_CUSTOM_INPUT_CHARS).optional(),
  /** Language to run; the interview's language when absent. */
  language: SupportedLanguageSchema.optional(),
  /**
   * The editor's current content, applied to the workspace before running. A run reads the
   * server's copy of the workspace, and the editor's own sync may still be in flight.
   */
  patch: WorkspacePatchSchema.optional(),
})
export type ExecuteRequest = z.infer<typeof ExecuteRequestSchema>
