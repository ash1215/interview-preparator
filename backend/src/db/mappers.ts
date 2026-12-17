// Row -> DTO mapping. DTOs are the only shapes that may leave the backend, so secrets such as
// `providerSessionId` and the interviewer guide are dropped here, in one place.
import {
  DifficultySchema,
  FunctionProblemSpecSchema,
  LldProblemSpecSchema,
  RoundTypeSchema,
  hasLldStress,
  type InterviewDto,
  type InterviewSummaryDto,
  type ProblemDto,
  type ProblemLldInfo,
  type ProblemTestsInfo,
  type TurnDto,
} from '@ip/shared'
import { HARNESS_LANGUAGES } from '../execution/harness/common'
import type { InterviewSummaryRow } from './repositories/interviewRepo'
import type { InterviewRow, ProblemRow, TurnRow } from './schema'

export function toInterviewDto(row: InterviewRow): InterviewDto {
  return {
    id: row.id,
    roundType: RoundTypeSchema.parse(row.roundType),
    status: row.status,
    problemId: row.problemId,
    customPrompt: row.customPrompt,
    config: row.config,
    aiProviderId: row.aiProviderId,
    aiModel: row.aiModel,
    voice: row.voiceConfig,
    currentPhase: row.currentPhase,
    twistInjected: row.twistInjected,
    elapsedActiveMs: row.elapsedActiveMs,
    createdAt: row.createdAt,
    completedAt: row.completedAt,
  }
}

export function toInterviewSummaryDto(row: InterviewSummaryRow): InterviewSummaryDto {
  return {
    ...toInterviewDto(row.interview),
    problemTitle: row.problemTitle,
    hireSignal: row.hireSignal,
    overallScore: row.overallScore,
  }
}

/** Omits `assembledPromptDebug`, which can contain interviewer-only context. */
export function toTurnDto(row: TurnRow): TurnDto {
  return {
    id: row.id,
    interviewId: row.interviewId,
    turnIndex: row.turnIndex,
    role: row.role,
    inputMode: row.inputMode,
    contentText: row.contentText,
    snapshotId: row.snapshotId,
    interrupted: row.interrupted,
    metrics: row.metrics ?? null,
    createdAt: row.createdAt,
  }
}

/** Omits the interviewer guide and the test harness (hidden cases). */
export function toProblemDto(row: ProblemRow): ProblemDto {
  return {
    id: row.id,
    roundType: RoundTypeSchema.parse(row.roundType),
    slug: row.slug,
    title: row.title,
    difficulty: DifficultySchema.parse(row.difficulty),
    topics: row.topics,
    promptMarkdown: row.promptMarkdown,
    starterFiles: row.starterFiles,
    tests: toTestsInfo(row.testHarness),
    lld: toLldInfo(row.testHarness),
  }
}

function toTestsInfo(harness: unknown): ProblemTestsInfo | null {
  const parsed = FunctionProblemSpecSchema.safeParse(harness)
  if (!parsed.success) return null
  const spec = parsed.data
  return {
    params: spec.params.map((p) => ({ name: p.name, type: p.type })),
    returns: spec.returns,
    sampleInput: JSON.stringify(spec.samples[0]?.args ?? []),
    sampleCount: spec.samples.length,
    hasHiddenTests: spec.hidden.length > 0,
    languages: [...HARNESS_LANGUAGES],
  }
}

function toLldInfo(harness: unknown): ProblemLldInfo | null {
  const parsed = LldProblemSpecSchema.safeParse(harness)
  if (!parsed.success) return null
  const spec = parsed.data
  return {
    className: spec.className,
    methods: spec.methods.map((m) => ({
      name: m.name,
      params: m.params.map((p) => ({ name: p.name, type: p.type })),
      returns: m.returns,
    })),
    languages: [...spec.languages],
    stressLanguages: spec.stress.length > 0 ? spec.languages.filter(hasLldStress) : [],
    testCount: spec.tests.length,
    coreTestCount: spec.tests.filter((t) => t.tier === 'core').length,
    stressCount: spec.stress.length,
  }
}
