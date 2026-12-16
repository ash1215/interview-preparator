import { and, asc, eq, gt, sql } from 'drizzle-orm'
import { turns, type NewTurn, type TurnRow } from '../schema'
import { toContext, type Generated, type RepoDeps } from './common'

export type AppendTurnInput = Omit<NewTurn, Generated | 'turnIndex'> & {
  id?: string
  /** Omit to take the next free index. Pass one to replay a known position. */
  turnIndex?: number
}

export type TurnPatch = Partial<
  Pick<TurnRow, 'contentText' | 'interrupted' | 'metrics' | 'snapshotId' | 'assembledPromptDebug'>
>

export function createTurnRepo(deps: RepoDeps) {
  const { db, now, newId } = toContext(deps)

  return {
    /**
     * Inserts a turn. The next index is computed inside the same transaction as the insert, so
     * two appends can never read the same maximum. The `UNIQUE(interview_id, turn_index)`
     * constraint remains the final guard.
     */
    append(input: AppendTurnInput): TurnRow {
      return db.transaction((tx) => {
        let turnIndex = input.turnIndex
        if (turnIndex === undefined) {
          const row = tx
            .select({ max: sql<number | null>`max(${turns.turnIndex})` })
            .from(turns)
            .where(eq(turns.interviewId, input.interviewId))
            .get()
          turnIndex = (row?.max ?? -1) + 1
        }
        return tx
          .insert(turns)
          .values({ ...input, id: input.id ?? newId(), turnIndex, createdAt: now() })
          .returning()
          .get()
      })
    },

    getById(id: string): TurnRow | undefined {
      return db.select().from(turns).where(eq(turns.id, id)).get()
    },

    /** Ordered by `turnIndex`. `afterIndex` returns only newer turns (reconnect catch-up). */
    listByInterview(interviewId: string, options: { afterIndex?: number } = {}): TurnRow[] {
      const where =
        options.afterIndex === undefined
          ? eq(turns.interviewId, interviewId)
          : and(eq(turns.interviewId, interviewId), gt(turns.turnIndex, options.afterIndex))
      return db.select().from(turns).where(where).orderBy(asc(turns.turnIndex)).all()
    },

    /** Highest index for the interview, or -1 when it has no turns. */
    lastIndex(interviewId: string): number {
      const row = db
        .select({ max: sql<number | null>`max(${turns.turnIndex})` })
        .from(turns)
        .where(eq(turns.interviewId, interviewId))
        .get()
      return row?.max ?? -1
    },

    update(id: string, patch: TurnPatch): TurnRow | undefined {
      if (Object.keys(patch).length === 0) return this.getById(id)
      return db.update(turns).set(patch).where(eq(turns.id, id)).returning().get()
    },
  }
}

export type TurnRepo = ReturnType<typeof createTurnRepo>
