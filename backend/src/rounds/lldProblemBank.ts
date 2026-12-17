// The bundled low-level design problems (PLAN P8.9). Each is a folder under
// `backend/content/lld-problems`:
//
//   <slug>/problem.json     id, title, difficulty, topics, and the facade spec with its tests
//   <slug>/prompt.md        the short statement the candidate sees
//   <slug>/guide.md         the interviewer's notes: hidden requirements, the twist (never shown)
//   <slug>/reference.<ext>  a correct solution per test language (java, py, ts)
//   <slug>/unsafe.<ext>     for stress problems: a solution that is NOT thread-safe, which the
//                           stress run must catch (used by `npm run problems:check`)
//
// Starter code and the "interface the tests use" section of the statement are generated from the
// spec, so a problem is written once.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import {
  DifficultySchema,
  LLD_TEST_LANGUAGES,
  LldProblemSpecSchema,
  lldFacadeFile,
  lldSnakeCase,
  type LldProblemSpec,
  type LldRoundConfig,
  type LldTestLanguage,
} from '@ip/shared'
import type { Repositories } from '../db/repositories'
import type { NewProblem, ProblemRow } from '../db/schema'
import { lldStarterFilesFor } from '../execution/lld/starters'
import type { Logger } from '../logger'

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

const EXTENSION: Readonly<Record<LldTestLanguage, string>> = {
  java: 'java',
  python: 'py',
  typescript: 'ts',
}

const ProblemFileSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{2,79}$/),
  slug: z.string().regex(SLUG).max(80),
  title: z.string().min(1).max(120),
  difficulty: DifficultySchema,
  topics: z
    .array(z.string().regex(/^[a-z_]{2,30}$/))
    .min(1)
    .max(5),
  spec: LldProblemSpecSchema,
})

export interface LoadedLldProblem {
  row: NewProblem
  spec: LldProblemSpec
  /** Source of the correct solution per language (the content of the facade file). */
  references: Partial<Record<LldTestLanguage, string>>
  /** Source of a solution that is not thread-safe, per language. */
  unsafe: Partial<Record<LldTestLanguage, string>>
}

export interface LldProblemBank {
  problems: LoadedLldProblem[]
  /** One line per problem that could not be loaded. The others are still returned. */
  issues: string[]
}

const readText = (file: string): string => readFileSync(file, 'utf8')

const TYPE_LABEL: Readonly<Record<string, string>> = {
  int: 'int',
  bool: 'bool',
  string: 'string',
  'int[]': 'int[]',
  'string[]': 'string[]',
  'int[][]': 'int[][]',
  void: 'nothing',
}

/** The part of the statement that tells the candidate what the tests call. */
export function interfaceSection(spec: LldProblemSpec): string {
  const params = (list: readonly { name: string; type: string }[]): string =>
    list.map((p) => `${p.name}: ${TYPE_LABEL[p.type] ?? p.type}`).join(', ')
  const lines = [
    '## The interface the tests use',
    '',
    `Design everything behind one class, \`${spec.className}\`. The tests create it and call these methods; how you build it is up to you.`,
    '',
    `- \`${spec.className}(${params(spec.constructorParams)})\``,
    ...spec.methods.map(
      (m) =>
        `- \`${m.name}(${params(m.params)})\` returns \`${TYPE_LABEL[m.returns]}\`${m.doc ? `: ${m.doc}` : ''}`,
    ),
    '',
    `Files: ${spec.languages
      .map((l) => `\`${lldFacadeFile(spec, l)}\``)
      .join(
        ', ',
      )}. In Python the method and parameter names are snake_case (\`${lldSnakeCase(spec.methods[0]?.name ?? 'method')}\`).`,
  ]
  return lines.join('\n')
}

function sourcesOf(base: string, prefix: string): Partial<Record<LldTestLanguage, string>> {
  const out: Partial<Record<LldTestLanguage, string>> = {}
  for (const language of LLD_TEST_LANGUAGES) {
    const file = path.join(base, `${prefix}.${EXTENSION[language]}`)
    if (existsSync(file)) out[language] = readText(file)
  }
  return out
}

function loadOne(dir: string, folder: string): LoadedLldProblem {
  const base = path.join(dir, folder)
  const file = (name: string): string => path.join(base, name)
  for (const required of ['problem.json', 'prompt.md', 'guide.md']) {
    if (!existsSync(file(required))) throw new Error(`${required} is missing`)
  }
  let json: unknown
  try {
    json = JSON.parse(readText(file('problem.json')))
  } catch (err) {
    throw new Error(`problem.json is not valid JSON: ${(err as Error).message}`)
  }
  const parsed = ProblemFileSchema.safeParse(json)
  if (!parsed.success) {
    const first = parsed.error.issues[0]
    throw new Error(`problem.json: ${first?.path.join('.') || '(root)'}: ${first?.message}`)
  }
  const meta = parsed.data
  if (meta.slug !== folder) {
    throw new Error(`the folder is "${folder}" but the slug is "${meta.slug}"`)
  }
  const prompt = readText(file('prompt.md')).trim()
  const guide = readText(file('guide.md')).trim()
  if (prompt === '') throw new Error('prompt.md is empty')
  if (guide === '') throw new Error('guide.md is empty')
  return {
    spec: meta.spec,
    references: sourcesOf(base, 'reference'),
    unsafe: sourcesOf(base, 'unsafe'),
    row: {
      id: meta.id,
      roundType: 'lld',
      slug: meta.slug,
      title: meta.title,
      difficulty: meta.difficulty,
      topics: meta.topics,
      promptMarkdown: `${prompt}\n\n${interfaceSection(meta.spec)}`,
      starterFiles: lldStarterFilesFor(meta.spec),
      testHarness: meta.spec,
      interviewerGuideMd: guide,
    },
  }
}

/** Reads every problem folder. A broken folder is reported in `issues` and skipped. */
export function loadLldProblemBank(dir: string): LldProblemBank {
  const problems: LoadedLldProblem[] = []
  const issues: string[] = []
  if (!existsSync(dir)) return { problems, issues: [`the problem folder ${dir} does not exist`] }
  const seenIds = new Map<string, string>()
  for (const folder of readdirSync(dir).sort()) {
    if (!statSync(path.join(dir, folder)).isDirectory()) continue
    try {
      const loaded = loadOne(dir, folder)
      const clash = seenIds.get(loaded.row.id)
      if (clash) throw new Error(`the id "${loaded.row.id}" is also used by ${clash}`)
      seenIds.set(loaded.row.id, folder)
      problems.push(loaded)
    } catch (err) {
      issues.push(`${folder}: ${(err as Error).message}`)
    }
  }
  return { problems, issues }
}

/** Writes the bank into the `problems` table. Safe to run at every start. */
export function seedLldProblemBank(
  repos: Pick<Repositories, 'problems'>,
  dir: string,
  log: Logger,
): number {
  const bank = loadLldProblemBank(dir)
  for (const issue of bank.issues) log.error({ issue }, 'design problem skipped')
  for (const problem of bank.problems) repos.problems.upsert(problem.row)
  log.info({ count: bank.problems.length, dir }, 'design problem bank loaded')
  return bank.problems.length
}

/** The stress scenarios of a stored problem, or 0 when it has none (or is not a design problem). */
function stressCountOf(problem: ProblemRow): number {
  const parsed = LldProblemSpecSchema.safeParse(problem.testHarness)
  return parsed.success ? parsed.data.stress.length : 0
}

/**
 * Picks a design problem for a round: when the candidate asked for stress runs it must have
 * stress scenarios; otherwise one that matches a focus area when there is one. `random` returns
 * a number in [0, 1), so tests can fix the choice.
 */
export function pickLldProblem(
  problems: readonly ProblemRow[],
  config: Pick<LldRoundConfig, 'concurrencyMode' | 'focusAreas'>,
  random: () => number = Math.random,
): ProblemRow | null {
  const wantsStress = config.concurrencyMode === 'executable_stress_test'
  const usable = wantsStress ? problems.filter((p) => stressCountOf(p) > 0) : [...problems]
  const onFocus = usable.filter((p) => p.topics.some((t) => config.focusAreas.includes(t as never)))
  const pool = onFocus.length > 0 ? onFocus : usable
  if (pool.length === 0) return null
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))] ?? null
}
