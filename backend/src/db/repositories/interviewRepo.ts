import { and, desc, eq, gte, lt } from 'drizzle-orm'
import type { HireSignal, InterviewStatus, RoundType } from '@ip/shared'
import { evaluations, interviews, problems, type InterviewRow, type NewInterview } from '../schema'
import { toContext, type Generated, type RepoDeps } from './common'

export type CreateInterviewInput = Omit<
  NewInterview,
  Generated | 'twistInjected' | 'elapsedActiveMs'
> &
  Partial<Pick<NewInterview, 'id' | 'twistInjected' | 'elapsedActiveMs'>>

export type InterviewPatch = Partial<Omit<InterviewRow, 'id' | 'createdAt'>>

export interface ListInterviewsOptions {
  status?: InterviewStatus
  roundType?: RoundType
  limit?: number
  offset?: number
}

export interface ListSummariesOptions extends ListInterviewsOptions {
  hireSignal?: HireSignal
  /** Created at or after, ms since the epoch. */
  from?: number
  /** Created before, ms since the epoch. */
  to?: number
}

/** An interview with the headline of its scorecard and the title of its problem. */
export interface InterviewSummaryRow {
  interview: InterviewRow
  hireSignal: HireSignal | null
  overallScore: number | null
  problemTitle: string | null
}

export function createInterviewRepo(deps: RepoDeps) {
  const { db, now, newId } = toContext(deps)

  return {
    create(input: CreateInterviewInput): InterviewRow {
      return db
        .insert(interviews)
        .values({ ...input, id: input.id ?? newId(), createdAt: now() })
        .returning()
        .get()
    },

    getById(id: string): InterviewRow | undefined {
      return db.select().from(interviews).where(eq(interviews.id, id)).get()
    },

    /** Newest first. */
    list(options: ListInterviewsOptions = {}): InterviewRow[] {
      const filters = [
        options.status ? eq(interviews.status, options.status) : undefined,
        options.roundType ? eq(interviews.roundType, options.roundType) : undefined,
      ].filter((f) => f !== undefined)
      return db
        .select()
        .from(interviews)
        .where(filters.length > 0 ? and(...filters) : undefined)
        .orderBy(desc(interviews.createdAt), desc(interviews.id))
        .limit(options.limit ?? 50)
        .offset(options.offset ?? 0)
        .all()
    },

    /** Newest first. Interviews without a scorecard never match a `hireSignal` filter. */
    listSummaries(options: ListSummariesOptions = {}): InterviewSummaryRow[] {
      const filters = [
        options.status ? eq(interviews.status, options.status) : undefined,
        options.roundType ? eq(interviews.roundType, options.roundType) : undefined,
        options.hireSignal ? eq(evaluations.hireSignal, options.hireSignal) : undefined,
        options.from !== undefined ? gte(interviews.createdAt, options.from) : undefined,
        options.to !== undefined ? lt(interviews.createdAt, options.to) : undefined,
      ].filter((f) => f !== undefined)
      return db
        .select({
          interview: interviews,
          hireSignal: evaluations.hireSignal,
          overallScore: evaluations.overallScore,
          problemTitle: problems.title,
        })
        .from(interviews)
        .leftJoin(evaluations, eq(evaluations.interviewId, interviews.id))
        .leftJoin(problems, eq(problems.id, interviews.problemId))
        .where(filters.length > 0 ? and(...filters) : undefined)
        .orderBy(desc(interviews.createdAt), desc(interviews.id))
        .limit(options.limit ?? 50)
        .offset(options.offset ?? 0)
        .all()
    },

    update(id: string, patch: InterviewPatch): InterviewRow | undefined {
      if (Object.keys(patch).length === 0) return this.getById(id)
      return db.update(interviews).set(patch).where(eq(interviews.id, id)).returning().get()
    },

    /** Cascades to turns, snapshots, execution runs and the evaluation. */
    delete(id: string): boolean {
      return db.delete(interviews).where(eq(interviews.id, id)).run().changes > 0
    },
  }
}

export type InterviewRepo = ReturnType<typeof createInterviewRepo>
