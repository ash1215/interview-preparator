import { and, asc, eq, sql } from 'drizzle-orm'
import type { Difficulty, RoundType } from '@ip/shared'
import { problems, type NewProblem, type ProblemRow } from '../schema'
import { toContext, type RepoDeps } from './common'

export interface ListProblemsOptions {
  roundType?: RoundType
  difficulty?: Difficulty
}

export function createProblemRepo(deps: RepoDeps) {
  const { db } = toContext(deps)

  return {
    /** Insert or replace by `id`, so re-seeding the bundled bank is idempotent. */
    upsert(problem: NewProblem): ProblemRow {
      return db
        .insert(problems)
        .values(problem)
        .onConflictDoUpdate({ target: problems.id, set: problem })
        .returning()
        .get()
    },

    getById(id: string): ProblemRow | undefined {
      return db.select().from(problems).where(eq(problems.id, id)).get()
    },

    getBySlug(slug: string): ProblemRow | undefined {
      return db.select().from(problems).where(eq(problems.slug, slug)).get()
    },

    /** Rows include the interviewer guide: map through a DTO before leaving the backend. */
    list(options: ListProblemsOptions = {}): ProblemRow[] {
      const filters = [
        options.roundType ? eq(problems.roundType, options.roundType) : undefined,
        options.difficulty ? eq(problems.difficulty, options.difficulty) : undefined,
      ].filter((f) => f !== undefined)
      return db
        .select()
        .from(problems)
        .where(filters.length > 0 ? and(...filters) : undefined)
        .orderBy(asc(problems.slug))
        .all()
    },

    count(): number {
      return (
        db
          .select({ n: sql<number>`count(*)` })
          .from(problems)
          .get()?.n ?? 0
      )
    },
  }
}

export type ProblemRepo = ReturnType<typeof createProblemRepo>
