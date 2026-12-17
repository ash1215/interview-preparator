// Low-level design problems that can be tested (PLAN P8.2, P8.4, P8.5, DESIGN §8.2).
//
// A machine-coding problem names one class (the facade) and the methods the tests call on it.
// The candidate designs everything behind that class. A test is a list of calls with the values
// they must return, written once in JSON; the runner for each language makes the calls through
// reflection and reports what came back, and the backend compares. Values are the same small
// types the function problems use, so one spec serves every language.
//
// Stress scenarios are written the same way: many threads call the same methods at the same
// moment, and the result is checked against a rule that a thread-safe class cannot break.
import { z } from 'zod'
import { SPEC_TYPES, SpecParamSchema, checkValue, type SpecType } from './problemSpec'

/** Languages the facade tests run in. The others can still run the candidate's own program. */
export const LLD_TEST_LANGUAGES = ['java', 'python', 'typescript'] as const
export type LldTestLanguage = (typeof LLD_TEST_LANGUAGES)[number]
export const LldTestLanguageSchema = z.enum(LLD_TEST_LANGUAGES)

/** Languages with real threads, where a stress run means something. */
export const LLD_STRESS_LANGUAGES = ['java', 'python'] as const

export function hasLldTests(language: string): language is LldTestLanguage {
  return (LLD_TEST_LANGUAGES as readonly string[]).includes(language)
}

export function hasLldStress(language: string): boolean {
  return (LLD_STRESS_LANGUAGES as readonly string[]).includes(language)
}

export const LLD_RETURN_TYPES = [...SPEC_TYPES, 'void'] as const
export const LldReturnTypeSchema = z.enum(LLD_RETURN_TYPES)
export type LldReturnType = z.infer<typeof LldReturnTypeSchema>

const IDENTIFIER = /^[a-z][a-zA-Z0-9]{0,39}$/
const CLASS_NAME = /^[A-Z][a-zA-Z0-9]{0,39}$/

/** Words that would not compile as a method or parameter name in at least one test language. */
const RESERVED = new Set([
  'abstract',
  'assert',
  'boolean',
  'break',
  'byte',
  'case',
  'catch',
  'char',
  'class',
  'const',
  'continue',
  'debugger',
  'def',
  'default',
  'del',
  'delete',
  'do',
  'double',
  'elif',
  'else',
  'enum',
  'except',
  'export',
  'extends',
  'false',
  'final',
  'finally',
  'float',
  'for',
  'from',
  'function',
  'global',
  'goto',
  'if',
  'implements',
  'import',
  'in',
  'instanceof',
  'int',
  'interface',
  'is',
  'lambda',
  'let',
  'long',
  'native',
  'new',
  'nonlocal',
  'not',
  'null',
  'or',
  'package',
  'pass',
  'private',
  'protected',
  'public',
  'raise',
  'return',
  'short',
  'static',
  'super',
  'switch',
  'synchronized',
  'this',
  'throw',
  'throws',
  'transient',
  'true',
  'try',
  'typeof',
  'var',
  'void',
  'volatile',
  'while',
  'with',
  'yield',
])

const NameSchema = z
  .string()
  .regex(IDENTIFIER, 'camelCase identifier')
  .refine((name) => !RESERVED.has(name), 'a reserved word cannot be a name')

export const LldMethodSchema = z.object({
  name: NameSchema,
  params: z.array(SpecParamSchema.extend({ name: NameSchema })).max(6),
  returns: LldReturnTypeSchema,
  /** One line for the starter code's comment. */
  doc: z.string().max(400).optional(),
})
export type LldMethod = z.infer<typeof LldMethodSchema>

/** One call in a test. `expect` is what it must return; `throws` says it must raise instead. */
export const LldStepSchema = z.object({
  call: NameSchema,
  args: z.array(z.unknown()),
  expect: z.unknown().optional(),
  throws: z.boolean().optional(),
})
export type LldStep = z.infer<typeof LldStepSchema>

export const LLD_TIERS = ['core', 'extended'] as const
export const LldTierSchema = z.enum(LLD_TIERS)
export type LldTier = z.infer<typeof LldTierSchema>

export const LldTestSchema = z.object({
  name: z.string().regex(/^[ -~]{1,80}$/),
  /** `core` tests run in every mode; `extended` ones only when a full solution is expected. */
  tier: LldTierSchema.default('core'),
  /** Arguments for the constructor. */
  construct: z.array(z.unknown()),
  steps: z.array(LldStepSchema).min(1).max(80),
})
export type LldTest = z.infer<typeof LldTestSchema>

export const LldCallSchema = z.object({ call: NameSchema, args: z.array(z.unknown()) })
export type LldCall = z.infer<typeof LldCallSchema>

export const LldCheckSchema = LldCallSchema.extend({ expect: z.unknown() })
export type LldCheck = z.infer<typeof LldCheckSchema>

export const MAX_STRESS_THREADS = 64
export const MAX_STRESS_ROUNDS = 1000

/**
 * Many threads, one object. Each round builds a fresh object (`construct`, then `setup` on one
 * thread), releases `threads` threads together, and each runs its `ops` entry (thread `t` runs
 * `ops[t % ops.length]`) `iterations` times. Then the rule is checked:
 * - `resultCount`: across all calls of the round, exactly `times` returned `value`;
 * - `final`: calls made afterwards on one thread, each of which must return its `expect`.
 * Anything thrown from a worker, a thread that does not finish (deadlock), or a broken rule is
 * a race.
 */
export const LldStressSchema = z.object({
  name: z.string().regex(/^[ -~]{1,80}$/),
  construct: z.array(z.unknown()),
  setup: z.array(LldStepSchema).max(40).default([]),
  threads: z.number().int().min(2).max(MAX_STRESS_THREADS),
  rounds: z.number().int().min(1).max(MAX_STRESS_ROUNDS),
  iterations: z.number().int().min(1).max(5000).default(1),
  ops: z.array(LldCallSchema).min(1).max(4),
  resultCount: z.object({ value: z.unknown(), times: z.number().int().nonnegative() }).optional(),
  final: z.array(LldCheckSchema).max(10).default([]),
})
export type LldStress = z.infer<typeof LldStressSchema>

export const LldProblemSpecSchema = z
  .object({
    kind: z.literal('lld'),
    /** The class the tests construct, for example `ParkingLot`. */
    className: z.string().regex(CLASS_NAME, 'PascalCase class name'),
    constructorParams: z.array(SpecParamSchema.extend({ name: NameSchema })).max(6),
    methods: z.array(LldMethodSchema).min(1).max(12),
    tests: z.array(LldTestSchema).min(1).max(40),
    stress: z.array(LldStressSchema).max(3).default([]),
    languages: z
      .array(LldTestLanguageSchema)
      .min(1)
      .default([...LLD_TEST_LANGUAGES]),
  })
  .superRefine((spec, ctx) => {
    const issue = (path: (string | number)[], message: string): void => {
      ctx.addIssue({ code: 'custom', path, message })
    }
    const names = spec.methods.map((m) => m.name)
    if (new Set(names).size !== names.length) issue(['methods'], 'method names must be unique')
    const methods = new Map(spec.methods.map((m) => [m.name, m]))
    const testNames = spec.tests.map((t) => t.name)
    if (new Set(testNames).size !== testNames.length) issue(['tests'], 'test names must be unique')
    const stressNames = spec.stress.map((s) => s.name)
    if (new Set(stressNames).size !== stressNames.length) {
      issue(['stress'], 'stress names must be unique')
    }

    const checkArgs = (
      path: (string | number)[],
      params: readonly { name: string; type: SpecType }[],
      args: readonly unknown[],
    ): void => {
      if (args.length !== params.length) {
        issue([...path, 'args'], `expected ${params.length} argument(s)`)
        return
      }
      params.forEach((param, i) => {
        const problem = checkValue(param.type, args[i])
        if (problem) issue([...path, 'args', i], `${param.name}: ${problem}`)
      })
    }
    const checkConstruct = (path: (string | number)[], args: readonly unknown[]): void => {
      if (args.length !== spec.constructorParams.length) {
        issue([...path, 'construct'], `expected ${spec.constructorParams.length} argument(s)`)
        return
      }
      spec.constructorParams.forEach((param, i) => {
        const problem = checkValue(param.type, args[i])
        if (problem) issue([...path, 'construct', i], `${param.name}: ${problem}`)
      })
    }
    const checkCall = (path: (string | number)[], call: string, args: readonly unknown[]) => {
      const method = methods.get(call)
      if (!method) {
        issue([...path, 'call'], `no method named "${call}"`)
        return null
      }
      checkArgs(path, method.params, args)
      return method
    }
    const checkStep = (path: (string | number)[], step: LldStep): void => {
      const method = checkCall(path, step.call, step.args)
      if (!method) return
      if (step.throws === true) {
        if (step.expect !== undefined) issue(path, 'a step that throws has no expected value')
        return
      }
      if (method.returns === 'void') {
        if (step.expect !== undefined) issue([...path, 'expect'], 'a void method returns nothing')
        return
      }
      // A step without `expect` is allowed: it only makes the call (for setup in a test).
      if (step.expect !== undefined) {
        const problem = checkValue(method.returns as SpecType, step.expect)
        if (problem) issue([...path, 'expect'], problem)
      }
    }

    spec.tests.forEach((test, t) => {
      checkConstruct(['tests', t], test.construct)
      test.steps.forEach((step, s) => checkStep(['tests', t, 'steps', s], step))
    })
    spec.stress.forEach((scenario, i) => {
      const at = ['stress', i]
      checkConstruct(at, scenario.construct)
      scenario.setup.forEach((step, s) => checkStep([...at, 'setup', s], step))
      scenario.ops.forEach((op, o) => checkCall([...at, 'ops', o], op.call, op.args))
      scenario.final.forEach((check, c) => {
        const method = checkCall([...at, 'final', c], check.call, check.args)
        if (method && method.returns !== 'void') {
          const problem = checkValue(method.returns as SpecType, check.expect)
          if (problem) issue([...at, 'final', c, 'expect'], problem)
        }
      })
      if (!scenario.resultCount && scenario.final.length === 0) {
        issue(at, 'a stress scenario needs a resultCount or at least one final check')
      }
      if (scenario.resultCount) {
        const typed = scenario.ops
          .map((op) => methods.get(op.call)?.returns)
          .filter((r): r is LldReturnType => r !== undefined && r !== 'void')
        const value = scenario.resultCount.value
        if (typed.length === 0 || typed.some((r) => checkValue(r as SpecType, value) !== null)) {
          issue([...at, 'resultCount', 'value'], 'value must match the return type of every op')
        }
      }
    })
    if (spec.stress.length > 0 && !spec.languages.some(hasLldStress)) {
      issue(['languages'], 'stress scenarios need a language with threads (java or python)')
    }
  })
export type LldProblemSpec = z.infer<typeof LldProblemSpecSchema>

// ── Names the runners and the starters agree on ──────────────────────────────

/** `ParkingLot` -> `parking_lot`. */
export function lldSnakeCase(name: string): string {
  return name
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
}

/** The file the facade class must live in, per language. */
export function lldFacadeFile(spec: Pick<LldProblemSpec, 'className'>, language: LldTestLanguage) {
  switch (language) {
    case 'java':
      return `${spec.className}.java`
    case 'python':
      return `${lldSnakeCase(spec.className)}.py`
    case 'typescript':
      return `${spec.className}.ts`
  }
}
