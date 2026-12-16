import { desc, eq } from 'drizzle-orm'
import { executionRuns, type ExecutionRunRow, type NewExecutionRun } from '../schema'
import { toContext, type Generated, type RepoDeps } from './common'

export type CreateExecutionRunInput = Omit<NewExecutionRun, Generated> & { id?: string }

export function createExecutionRepo(deps: RepoDeps) {
  const { db, now, newId } = toContext(deps)

  return {
    create(input: CreateExecutionRunInput): ExecutionRunRow {
      return db
        .insert(executionRuns)
        .values({ ...input, id: input.id ?? newId(), createdAt: now() })
        .returning()
        .get()
    },

    getById(id: string): ExecutionRunRow | undefined {
      return db.select().from(executionRuns).where(eq(executionRuns.id, id)).get()
    },

    /** Newest first. */
    listByInterview(interviewId: string, limit = 50): ExecutionRunRow[] {
      return db
        .select()
        .from(executionRuns)
        .where(eq(executionRuns.interviewId, interviewId))
        .orderBy(desc(executionRuns.createdAt), desc(executionRuns.id))
        .limit(limit)
        .all()
    },

    getLatest(interviewId: string): ExecutionRunRow | undefined {
      return this.listByInterview(interviewId, 1)[0]
    },
  }
}

export type ExecutionRepo = ReturnType<typeof createExecutionRepo>
