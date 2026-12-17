// Round types and per-round configuration schemas (PRD §3). The same schemas validate
// requests on the backend and drive the schema-based setup form on the frontend.
import { z } from 'zod'

export const ROUND_TYPES = ['dsa', 'lld', 'hld'] as const
export const RoundTypeSchema = z.enum(ROUND_TYPES)
export type RoundType = z.infer<typeof RoundTypeSchema>

export const SUPPORTED_LANGUAGES = [
  'python',
  'typescript',
  'javascript',
  'java',
  'cpp',
  'go',
  'rust',
] as const
export const SupportedLanguageSchema = z.enum(SUPPORTED_LANGUAGES)
export type SupportedLanguage = z.infer<typeof SupportedLanguageSchema>

const unique = <T>(items: readonly T[]): boolean => new Set(items).size === items.length

// ── DSA (PRD §3.1) ───────────────────────────────────────────────────────────

export const DSA_TOPICS = [
  'arrays',
  'graphs',
  'dp',
  'trees',
  'tries',
  'heaps',
  'sliding_window',
  'backtracking',
  'surprise_me',
] as const

export const DsaRoundConfigSchema = z.object({
  difficulty: z.enum(['easy', 'medium', 'hard', 'adaptive']).default('medium'),
  topics: z
    .array(z.enum(DSA_TOPICS))
    .min(1)
    .refine(unique, 'topics must be unique')
    .default(['surprise_me']),
  language: SupportedLanguageSchema.default('python'),
  executionMode: z
    .enum(['runnable_with_tests', 'runnable_custom_only', 'dry_run_no_exec'])
    .default('runnable_with_tests'),
  problemSource: z.enum(['curated_bank', 'ai_generated', 'custom_paste']).default('curated_bank'),
  questionStructure: z
    .enum(['single_with_followups', 'two_questions'])
    .default('single_with_followups'),
  interviewerStyle: z
    .enum(['coaching', 'faang_neutral', 'stress_bar_raiser'])
    .default('faang_neutral'),
  hintPolicy: z
    .enum(['proactive_on_stall', 'on_request_only', 'strict_none'])
    .default('on_request_only'),
  durationMinutes: z.union([z.literal(30), z.literal(45), z.literal(60)]).default(45),
})
export type DsaRoundConfig = z.infer<typeof DsaRoundConfigSchema>

// ── LLD (PRD §3.2) ───────────────────────────────────────────────────────────

export const LLD_FOCUS_AREAS = [
  'solid',
  'design_patterns',
  'concurrency',
  'error_handling',
  'in_memory_indexing',
  'clean_testing',
] as const

export const LLD_LANGUAGES = ['java', 'python', 'typescript', 'cpp', 'go', 'rust'] as const

export const LldRoundConfigSchema = z.object({
  codeExpectation: z
    .enum(['full_runnable', 'skeleton_and_core', 'interfaces_and_pseudocode'])
    .default('skeleton_and_core'),
  concurrencyMode: z
    .enum(['none', 'conceptual_discussion', 'executable_stress_test'])
    .default('conceptual_discussion'),
  umlExpectation: z.enum(['optional', 'required_before_code', 'code_only']).default('optional'),
  extensibilityTwist: z.boolean().default(true),
  focusAreas: z
    .array(z.enum(LLD_FOCUS_AREAS))
    .min(1)
    .refine(unique, 'focusAreas must be unique')
    .default(['solid', 'design_patterns']),
  language: z.enum(LLD_LANGUAGES).default('java'),
  durationMinutes: z.union([z.literal(45), z.literal(60), z.literal(90)]).default(60),
})
export type LldRoundConfig = z.infer<typeof LldRoundConfigSchema>

// ── HLD (PRD §3.3) ───────────────────────────────────────────────────────────

export const HLD_DEEP_DIVE_AREAS = [
  'partitioning',
  'caching',
  'consistency_consensus',
  'messaging_queues',
  'fault_tolerance_dr',
  'observability_security',
] as const

export const HLD_DOMAIN_CATEGORIES = [
  'read_heavy',
  'write_heavy_streaming',
  'fintech_transactional',
  'realtime_collab',
  'storage_infra',
  'ai_ml_systems',
  'surprise_me',
] as const

export const HldRoundConfigSchema = z.object({
  targetLevel: z.enum(['l3_junior', 'l4_mid', 'l5_senior', 'l6_staff']).default('l5_senior'),
  domainCategory: z.enum(HLD_DOMAIN_CATEGORIES).default('surprise_me'),
  boeEstimationDepth: z
    .enum(['skip', 'light_sanity_check', 'rigorous_math'])
    .default('light_sanity_check'),
  deepDiveAreas: z
    .array(z.enum(HLD_DEEP_DIVE_AREAS))
    .min(1)
    .refine(unique, 'deepDiveAreas must be unique')
    .default(['partitioning', 'caching', 'fault_tolerance_dr']),
  interviewerLedVsCandidateLed: z.enum(['candidate_led', 'guided']).default('candidate_led'),
  durationMinutes: z.union([z.literal(45), z.literal(60)]).default(45),
})
export type HldRoundConfig = z.infer<typeof HldRoundConfigSchema>

// ── Registry ─────────────────────────────────────────────────────────────────

export type RoundConfig = DsaRoundConfig | LldRoundConfig | HldRoundConfig

export const ROUND_CONFIG_SCHEMAS = {
  dsa: DsaRoundConfigSchema,
  lld: LldRoundConfigSchema,
  hld: HldRoundConfigSchema,
} as const satisfies Record<RoundType, z.ZodType>

export interface RoundConfigByType {
  dsa: DsaRoundConfig
  lld: LldRoundConfig
  hld: HldRoundConfig
}

/** Parses `input` with the schema for `roundType`; `undefined` yields all defaults. */
export function parseRoundConfig<T extends RoundType>(
  roundType: T,
  input: unknown,
): RoundConfigByType[T] {
  const schema: z.ZodType = ROUND_CONFIG_SCHEMAS[roundType]
  return schema.parse(input ?? {}) as RoundConfigByType[T]
}
