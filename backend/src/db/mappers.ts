// Row -> DTO mapping. DTOs are the only shapes that may leave the backend, so secrets such as
// `providerSessionId` and the interviewer guide are dropped here, in one place.
import {
  DifficultySchema,
  RoundTypeSchema,
  type InterviewDto,
  type ProblemDto,
  type TurnDto,
} from '@ip/shared'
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
  }
}
