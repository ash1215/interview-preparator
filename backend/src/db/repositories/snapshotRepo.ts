import { asc, desc, eq, and, sql } from 'drizzle-orm'
import { workspaceSnapshots, type NewSnapshot, type SnapshotRow } from '../schema'
import { toContext, type Generated, type RepoDeps } from './common'

export type CreateSnapshotInput = Omit<NewSnapshot, Generated | 'revision'> & {
  id?: string
  /** Omit to take the next revision for the interview. */
  revision?: number
}

export function createSnapshotRepo(deps: RepoDeps) {
  const { db, now, newId } = toContext(deps)

  return {
    create(input: CreateSnapshotInput): SnapshotRow {
      return db.transaction((tx) => {
        let revision = input.revision
        if (revision === undefined) {
          const row = tx
            .select({ max: sql<number | null>`max(${workspaceSnapshots.revision})` })
            .from(workspaceSnapshots)
            .where(eq(workspaceSnapshots.interviewId, input.interviewId))
            .get()
          revision = (row?.max ?? 0) + 1
        }
        return tx
          .insert(workspaceSnapshots)
          .values({ ...input, id: input.id ?? newId(), revision, createdAt: now() })
          .returning()
          .get()
      })
    },

    getById(id: string): SnapshotRow | undefined {
      return db.select().from(workspaceSnapshots).where(eq(workspaceSnapshots.id, id)).get()
    },

    getByRevision(interviewId: string, revision: number): SnapshotRow | undefined {
      return db
        .select()
        .from(workspaceSnapshots)
        .where(
          and(
            eq(workspaceSnapshots.interviewId, interviewId),
            eq(workspaceSnapshots.revision, revision),
          ),
        )
        .get()
    },

    getLatest(interviewId: string): SnapshotRow | undefined {
      return db
        .select()
        .from(workspaceSnapshots)
        .where(eq(workspaceSnapshots.interviewId, interviewId))
        .orderBy(desc(workspaceSnapshots.revision))
        .limit(1)
        .get()
    },

    /** Oldest first; used by timeline replay. */
    listByInterview(interviewId: string): SnapshotRow[] {
      return db
        .select()
        .from(workspaceSnapshots)
        .where(eq(workspaceSnapshots.interviewId, interviewId))
        .orderBy(asc(workspaceSnapshots.revision))
        .all()
    },
  }
}

export type SnapshotRepo = ReturnType<typeof createSnapshotRepo>
