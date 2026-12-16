import { eq } from 'drizzle-orm'
import type { InterviewScorecard } from '@ip/shared'
import { evaluations, type EvaluationRow } from '../schema'
import { toContext, type RepoDeps } from './common'

export function createEvaluationRepo(deps: RepoDeps) {
  const { db, now } = toContext(deps)

  return {
    /** One evaluation per interview: re-evaluating replaces the previous one. */
    upsert(interviewId: string, scorecard: InterviewScorecard): EvaluationRow {
      const values = {
        hireSignal: scorecard.hireSignal,
        overallScore: scorecard.overallScore,
        executiveSummary: scorecard.executiveSummary,
        dimensions: scorecard.dimensions,
        strengths: scorecard.strengths,
        improvements: scorecard.improvements,
        timeline: scorecard.timeline,
        referenceSolutionMd: scorecard.referenceSolutionMarkdown,
        createdAt: now(),
      }
      return db
        .insert(evaluations)
        .values({ interviewId, ...values })
        .onConflictDoUpdate({ target: evaluations.interviewId, set: values })
        .returning()
        .get()
    },

    get(interviewId: string): EvaluationRow | undefined {
      return db.select().from(evaluations).where(eq(evaluations.interviewId, interviewId)).get()
    },

    delete(interviewId: string): boolean {
      return (
        db.delete(evaluations).where(eq(evaluations.interviewId, interviewId)).run().changes > 0
      )
    },
  }
}

export type EvaluationRepo = ReturnType<typeof createEvaluationRepo>

/** Rebuilds the shared scorecard shape from a stored row. */
export function evaluationRowToScorecard(row: EvaluationRow): InterviewScorecard {
  return {
    hireSignal: row.hireSignal,
    overallScore: row.overallScore,
    executiveSummary: row.executiveSummary,
    dimensions: row.dimensions,
    strengths: row.strengths,
    improvements: row.improvements,
    timeline: row.timeline,
    referenceSolutionMarkdown: row.referenceSolutionMd,
  }
}
