// The bundled system-design prompts (PLAN P9.8). Each is a folder under `backend/content/hld-problems`:
//
//   <slug>/problem.json   id, title, difficulty, the domain category, and topic tags
//   <slug>/prompt.md      the short statement the candidate sees
//   <slug>/guide.md       the interviewer's notes: numbers to give when asked, expected components,
//                         bottlenecks, follow-ups, a hint ladder (never shown)
//
// A design problem has no starter code and no tests, so the problem row carries only the text.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import {
  DifficultySchema,
  HLD_DOMAIN_CATEGORIES,
  type Difficulty,
  type HldRoundConfig,
} from '@ip/shared'
import type { Repositories } from '../db/repositories'
import type { NewProblem, ProblemRow } from '../db/schema'
import type { Logger } from '../logger'

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** The categories a prompt can belong to: every domain the round can ask for, except "surprise me". */
export const HLD_CATEGORIES = HLD_DOMAIN_CATEGORIES.filter((c) => c !== 'surprise_me')

const ProblemFileSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{2,79}$/),
  slug: z.string().regex(SLUG).max(80),
  title: z.string().min(1).max(120),
  difficulty: DifficultySchema,
  category: z.enum(HLD_CATEGORIES as [string, ...string[]]),
  topics: z
    .array(z.string().regex(/^[a-z_]{2,30}$/))
    .max(6)
    .default([]),
})

export interface HldProblemBank {
  problems: NewProblem[]
  /** One line per problem that could not be loaded. The others are still returned. */
  issues: string[]
}

const readText = (file: string): string => readFileSync(file, 'utf8')

function loadOne(dir: string, folder: string): NewProblem {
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
  if (meta.slug !== folder)
    throw new Error(`the folder is "${folder}" but the slug is "${meta.slug}"`)
  const prompt = readText(file('prompt.md')).trim()
  const guide = readText(file('guide.md')).trim()
  if (prompt === '') throw new Error('prompt.md is empty')
  if (guide === '') throw new Error('guide.md is empty')
  return {
    id: meta.id,
    roundType: 'hld',
    slug: meta.slug,
    title: meta.title,
    difficulty: meta.difficulty,
    // The category goes first: the picker looks for it among the topics.
    topics: [meta.category, ...meta.topics.filter((t) => t !== meta.category)],
    promptMarkdown: prompt,
    starterFiles: {},
    testHarness: null,
    interviewerGuideMd: guide,
  }
}

/** Reads every problem folder. A broken folder is reported in `issues` and skipped. */
export function loadHldProblemBank(dir: string): HldProblemBank {
  const problems: NewProblem[] = []
  const issues: string[] = []
  if (!existsSync(dir)) return { problems, issues: [`the problem folder ${dir} does not exist`] }
  const seenIds = new Map<string, string>()
  for (const folder of readdirSync(dir).sort()) {
    if (!statSync(path.join(dir, folder)).isDirectory()) continue
    try {
      const loaded = loadOne(dir, folder)
      const clash = seenIds.get(loaded.id)
      if (clash) throw new Error(`the id "${loaded.id}" is also used by ${clash}`)
      seenIds.set(loaded.id, folder)
      problems.push(loaded)
    } catch (err) {
      issues.push(`${folder}: ${(err as Error).message}`)
    }
  }
  return { problems, issues }
}

/** Writes the bank into the `problems` table. Safe to run at every start. */
export function seedHldProblemBank(
  repos: Pick<Repositories, 'problems'>,
  dir: string,
  log: Logger,
): number {
  const bank = loadHldProblemBank(dir)
  for (const issue of bank.issues) log.error({ issue }, 'system design problem skipped')
  for (const problem of bank.problems) repos.problems.upsert(problem)
  log.info({ count: bank.problems.length, dir }, 'system design problem bank loaded')
  return bank.problems.length
}

/** The difficulties that suit each target level. */
const DIFFICULTIES_FOR_LEVEL: Readonly<
  Record<HldRoundConfig['targetLevel'], readonly Difficulty[]>
> = {
  l3_junior: ['easy'],
  l4_mid: ['easy', 'medium'],
  l5_senior: ['medium', 'hard'],
  l6_staff: ['hard'],
}

/**
 * Picks a prompt for a round: the requested domain when there is one, at a difficulty that suits
 * the target level. Each filter is dropped when it would leave nothing, so a round always gets a
 * prompt when the bank has any. `random` returns a number in [0, 1), so tests can fix the choice.
 */
export function pickHldProblem(
  problems: readonly ProblemRow[],
  config: Pick<HldRoundConfig, 'domainCategory' | 'targetLevel'>,
  random: () => number = Math.random,
): ProblemRow | null {
  let pool = [...problems]
  if (config.domainCategory !== 'surprise_me') {
    const inDomain = pool.filter((p) => p.topics.includes(config.domainCategory))
    if (inDomain.length > 0) pool = inDomain
  }
  const suitable = pool.filter((p) =>
    DIFFICULTIES_FOR_LEVEL[config.targetLevel].includes(p.difficulty),
  )
  if (suitable.length > 0) pool = suitable
  if (pool.length === 0) return null
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))] ?? null
}
