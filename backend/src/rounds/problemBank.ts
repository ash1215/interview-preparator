// The bundled problem bank (PLAN P6.8). Each problem is a folder under `backend/content/problems`:
//
//   <slug>/problem.json   id, title, difficulty, topics, and the function spec with its cases
//   <slug>/prompt.md      the statement the candidate sees
//   <slug>/guide.md       the interviewer's notes (never shown to the candidate)
//   <slug>/reference.py   a correct solution, used by the self-check (`npm run problems:check`)
//
// Starter code for every language is generated from the spec, so a problem is written once.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import {
  DifficultySchema,
  FunctionProblemSpecSchema,
  type DsaRoundConfig,
  type FunctionProblemSpec,
} from '@ip/shared'
import type { Repositories } from '../db/repositories'
import type { NewProblem, ProblemRow } from '../db/schema'
import type { Logger } from '../logger'
import { starterFilesFor } from '../execution/harness/starters'

export const PROBLEM_FILE = 'problem.json'
export const PROMPT_FILE = 'prompt.md'
export const GUIDE_FILE = 'guide.md'
export const REFERENCE_FILE = 'reference.py'

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

const ProblemFileSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{2,79}$/),
  slug: z.string().regex(SLUG).max(80),
  title: z.string().min(1).max(120),
  difficulty: DifficultySchema,
  topics: z
    .array(z.string().regex(/^[a-z_]{2,30}$/))
    .min(1)
    .max(5),
  spec: FunctionProblemSpecSchema,
})

export interface LoadedProblem {
  row: NewProblem
  spec: FunctionProblemSpec
  /** Python source of the reference solution, when the folder has one. */
  reference: string | null
}

export interface ProblemBank {
  problems: LoadedProblem[]
  /** One line per problem that could not be loaded. The others are still returned. */
  issues: string[]
}

function readText(file: string): string {
  return readFileSync(file, 'utf8')
}

function loadOne(dir: string, folder: string): LoadedProblem {
  const base = path.join(dir, folder)
  const file = (name: string): string => path.join(base, name)
  for (const required of [PROBLEM_FILE, PROMPT_FILE, GUIDE_FILE]) {
    if (!existsSync(file(required))) throw new Error(`${required} is missing`)
  }
  let json: unknown
  try {
    json = JSON.parse(readText(file(PROBLEM_FILE)))
  } catch (err) {
    throw new Error(`${PROBLEM_FILE} is not valid JSON: ${(err as Error).message}`)
  }
  const parsed = ProblemFileSchema.safeParse(json)
  if (!parsed.success) {
    const first = parsed.error.issues[0]
    throw new Error(`${PROBLEM_FILE}: ${first?.path.join('.') || '(root)'}: ${first?.message}`)
  }
  const meta = parsed.data
  if (meta.slug !== folder)
    throw new Error(`the folder is "${folder}" but the slug is "${meta.slug}"`)
  const prompt = readText(file(PROMPT_FILE)).trim()
  const guide = readText(file(GUIDE_FILE)).trim()
  if (prompt === '') throw new Error(`${PROMPT_FILE} is empty`)
  if (guide === '') throw new Error(`${GUIDE_FILE} is empty`)
  return {
    spec: meta.spec,
    reference: existsSync(file(REFERENCE_FILE)) ? readText(file(REFERENCE_FILE)) : null,
    row: {
      id: meta.id,
      roundType: 'dsa',
      slug: meta.slug,
      title: meta.title,
      difficulty: meta.difficulty,
      topics: meta.topics,
      promptMarkdown: prompt,
      starterFiles: starterFilesFor(meta.spec),
      testHarness: meta.spec,
      interviewerGuideMd: guide,
    },
  }
}

/** Reads every problem folder. A broken folder is reported in `issues` and skipped. */
export function loadProblemBank(dir: string): ProblemBank {
  const problems: LoadedProblem[] = []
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
export function seedProblemBank(
  repos: Pick<Repositories, 'problems'>,
  dir: string,
  log: Logger,
): number {
  const bank = loadProblemBank(dir)
  for (const issue of bank.issues) log.error({ issue }, 'problem skipped')
  for (const problem of bank.problems) repos.problems.upsert(problem.row)
  log.info({ count: bank.problems.length, dir }, 'problem bank loaded')
  return bank.problems.length
}

/**
 * Picks a problem for a round that uses the curated bank: the configured difficulty and one of the
 * chosen topics when there is such a problem, otherwise the closest thing there is. `random`
 * returns a number in [0, 1), so tests can fix the choice.
 */
export function pickCuratedProblem(
  problems: readonly ProblemRow[],
  config: { difficulty: DsaRoundConfig['difficulty']; topics: readonly string[] },
  random: () => number = Math.random,
): ProblemRow | null {
  const difficulty = config.difficulty === 'adaptive' ? 'medium' : config.difficulty
  const anyTopic = config.topics.includes('surprise_me')
  const onTopic = (p: ProblemRow): boolean =>
    anyTopic || p.topics.some((t) => config.topics.includes(t))
  const tiers = [
    problems.filter((p) => p.difficulty === difficulty && onTopic(p)),
    problems.filter(onTopic),
    problems.filter((p) => p.difficulty === difficulty),
    [...problems],
  ]
  const pool = tiers.find((tier) => tier.length > 0)
  if (!pool) return null
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))] ?? null
}
