// Post-interview scorecard (PRD §9, DESIGN §3.1 `evaluations`).
// The same schema validates the model output and, as JSON Schema, constrains it via
// `claude --json-schema`. Keep it free of transforms so `z.toJSONSchema` can represent it.
import { z } from 'zod'

export const HIRE_SIGNALS = [
  'strong_no_hire',
  'no_hire',
  'lean_no_hire',
  'lean_hire',
  'hire',
  'strong_hire',
] as const
export const HireSignalSchema = z.enum(HIRE_SIGNALS)
export type HireSignal = z.infer<typeof HireSignalSchema>

/** Points back at the transcript or workspace so claims are checkable. */
export const EvidenceSchema = z.object({
  quote: z.string().max(600),
  turnIndex: z.number().int().nonnegative().optional(),
  filePath: z.string().max(200).optional(),
  line: z.number().int().positive().optional(),
  component: z.string().max(100).optional(),
})
export type Evidence = z.infer<typeof EvidenceSchema>

export const DimensionScoreSchema = z.object({
  /** Stable machine id, e.g. `algorithmic_optimality`. */
  id: z.string().regex(/^[a-z0-9_]{1,60}$/),
  label: z.string().min(1).max(100),
  /** 1 (poor) to 5 (excellent). */
  score: z.number().int().min(1).max(5),
  rationale: z.string().max(2000),
  evidence: z.array(EvidenceSchema).max(8),
})
export type DimensionScore = z.infer<typeof DimensionScoreSchema>

export const ImprovementItemSchema = z.object({
  title: z.string().min(1).max(150),
  detail: z.string().max(2000),
  suggestedRewrite: z.string().max(4000).optional(),
  evidence: EvidenceSchema.optional(),
})
export type ImprovementItem = z.infer<typeof ImprovementItemSchema>

export const TimelineAnnotationSchema = z.object({
  turnIndex: z.number().int().nonnegative(),
  label: z.string().min(1).max(200),
  sentiment: z.enum(['positive', 'neutral', 'negative']),
})
export type TimelineAnnotation = z.infer<typeof TimelineAnnotationSchema>

export const InterviewScorecardSchema = z.object({
  hireSignal: HireSignalSchema,
  /** 0 to 100. */
  overallScore: z.number().int().min(0).max(100),
  executiveSummary: z.string().min(1).max(3000),
  dimensions: z.array(DimensionScoreSchema).min(1).max(12),
  strengths: z.array(z.string().max(500)).max(10),
  improvements: z.array(ImprovementItemSchema).max(12),
  timeline: z.array(TimelineAnnotationSchema).max(40),
  referenceSolutionMarkdown: z.string().max(20_000),
})
export type InterviewScorecard = z.infer<typeof InterviewScorecardSchema>

/** JSON Schema (draft 2020-12) for `--json-schema`, without the `$schema` marker. */
export function interviewScorecardJsonSchema(): Record<string, unknown> {
  const schema = { ...z.toJSONSchema(InterviewScorecardSchema) } as Record<string, unknown>
  delete schema.$schema
  return schema
}
