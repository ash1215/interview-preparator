import { and, desc, eq } from 'drizzle-orm'
import type { InterviewStatus, RoundType } from '@ip/shared'
import { interviews, type InterviewRow, type NewInterview } from '../schema'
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
