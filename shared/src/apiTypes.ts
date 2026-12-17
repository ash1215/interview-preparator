// REST DTOs, response envelopes and error codes (DESIGN §3, §4, PRD §8).
import { z } from 'zod'
import {
  DsaRoundConfigSchema,
  HldRoundConfigSchema,
  LldRoundConfigSchema,
  RoundTypeSchema,
  type RoundConfig,
  type RoundType,
} from './rounds'
import { HireSignalSchema, type HireSignal, type InterviewScorecard } from './scorecard'
import { WorkspacePatchSchema, type WorkspaceState } from './workspace'

// ── Envelopes ────────────────────────────────────────────────────────────────

export interface DataEnvelope<T> {
  data: T
}

export const ERROR_CODES = [
  'VALIDATION_ERROR',
  'NOT_FOUND',
  'CONFLICT',
  'PAYLOAD_TOO_LARGE',
  'FORBIDDEN_ORIGIN',
  'INTERVIEW_NOT_ACTIVE',
  'TURN_IN_PROGRESS',
  'PROVIDER_UNAVAILABLE',
  'PROVIDER_FAILED',
  'EXECUTION_DISABLED',
  'UNSUPPORTED_LANGUAGE',
  'SANDBOX_UNAVAILABLE',
  'SANDBOX_TIMEOUT',
  'STT_UNAVAILABLE',
  'TTS_UNAVAILABLE',
  'VAD_UNAVAILABLE',
  'EVALUATION_FAILED',
  'UNSUPPORTED_MESSAGE',
  'INTERNAL_ERROR',
] as const
export const ErrorCodeSchema = z.enum(ERROR_CODES)
export type ErrorCode = z.infer<typeof ErrorCodeSchema>

export interface ErrorEnvelope {
  error: {
    code: ErrorCode
    message: string
    /** Field-level validation issues or other structured, non-sensitive detail. */
    details?: unknown
    requestId?: string
  }
}

// ── Voice ────────────────────────────────────────────────────────────────────

export const VoiceSessionConfigSchema = z.object({
  enabled: z.boolean().default(false),
  mode: z.enum(['ptt', 'vad']).default('ptt'),
  /** Silence before an utterance is committed (thinking-pause hangover, DESIGN §9.2). */
  vadSilenceMs: z.number().int().min(300).max(5000).default(1350),
  ttsEnabled: z.boolean().default(true),
  voiceId: z
    .string()
    .regex(/^[a-zA-Z0-9_-]{1,64}$/)
    .default('af_heart'),
  speed: z.number().min(0.5).max(2).default(1),
})
export type VoiceSessionConfig = z.infer<typeof VoiceSessionConfigSchema>

// ── Interviews ───────────────────────────────────────────────────────────────

export const INTERVIEW_STATUSES = [
  'initializing',
  'active',
  'paused',
  'evaluating',
  'completed',
  'abandoned',
] as const
export const InterviewStatusSchema = z.enum(INTERVIEW_STATUSES)
export type InterviewStatus = z.infer<typeof InterviewStatusSchema>

/** Provider ids are open strings so new providers need no change here (PRD §3.4). */
export const AiProviderIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/)

export const TURN_ROLES = ['interviewer', 'candidate', 'system'] as const
export const TurnRoleSchema = z.enum(TURN_ROLES)
export type TurnRole = z.infer<typeof TurnRoleSchema>

export const INPUT_MODES = ['text', 'voice', 'system'] as const
export const InputModeSchema = z.enum(INPUT_MODES)
export type InputMode = z.infer<typeof InputModeSchema>

export const TurnMetricsSchema = z.object({
  sttMs: z.number().nonnegative().optional(),
  flushMs: z.number().nonnegative().optional(),
  ttftMs: z.number().nonnegative().optional(),
  ttsFirstAudioMs: z.number().nonnegative().optional(),
  totalMs: z.number().nonnegative().optional(),
  inTokens: z.number().int().nonnegative().optional(),
  outTokens: z.number().int().nonnegative().optional(),
})
export type TurnMetrics = z.infer<typeof TurnMetricsSchema>

export interface TurnDto {
  id: string
  interviewId: string
  turnIndex: number
  role: TurnRole
  inputMode: InputMode
  contentText: string
  snapshotId: string | null
  interrupted: boolean
  metrics: TurnMetrics | null
  createdAt: number
}

/** Never includes `providerSessionId` or any interviewer-only material. */
export interface InterviewDto {
  id: string
  roundType: z.infer<typeof RoundTypeSchema>
  status: InterviewStatus
  problemId: string | null
  customPrompt: string | null
  config: RoundConfig
  aiProviderId: string
  aiModel: string | null
  voice: VoiceSessionConfig
  currentPhase: string
  twistInjected: boolean
  elapsedActiveMs: number
  createdAt: number
  completedAt: number | null
}

export const MAX_CUSTOM_PROMPT_CHARS = 20_000

const createBase = {
  problemId: z.string().min(1).max(100).optional(),
  customPrompt: z.string().min(1).max(MAX_CUSTOM_PROMPT_CHARS).optional(),
  aiProviderId: AiProviderIdSchema.default('claude-cli'),
  aiModel: z.string().min(1).max(100).optional(),
  voice: VoiceSessionConfigSchema.prefault({}),
}

/** `POST /api/v1/interviews` body. `config` may be omitted or partial: defaults fill in. */
export const CreateInterviewRequestSchema = z.discriminatedUnion('roundType', [
  z.object({
    roundType: z.literal('dsa'),
    config: DsaRoundConfigSchema.prefault({}),
    ...createBase,
  }),
  z.object({
    roundType: z.literal('lld'),
    config: LldRoundConfigSchema.prefault({}),
    ...createBase,
  }),
  z.object({
    roundType: z.literal('hld'),
    config: HldRoundConfigSchema.prefault({}),
    ...createBase,
  }),
])
export type CreateInterviewRequest = z.infer<typeof CreateInterviewRequestSchema>

export const ListInterviewsQuerySchema = z.object({
  status: InterviewStatusSchema.optional(),
  roundType: RoundTypeSchema.optional(),
  /** Only interviews whose scorecard has this hire signal. */
  hireSignal: HireSignalSchema.optional(),
  /** Created at or after this time (ms since the epoch). */
  from: z.coerce.number().int().nonnegative().optional(),
  /** Created before this time (ms since the epoch). */
  to: z.coerce.number().int().nonnegative().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
})
export type ListInterviewsQuery = z.infer<typeof ListInterviewsQuerySchema>

/** One row of the history list: the interview plus the headline of its scorecard, if it has one. */
export interface InterviewSummaryDto extends InterviewDto {
  problemTitle: string | null
  hireSignal: HireSignal | null
  overallScore: number | null
}

/** `POST /interviews/:id/end` body. `patch` is the candidate's last edits, applied before the end. */
export const EndInterviewRequestSchema = z.object({
  patch: WorkspacePatchSchema.optional(),
})
export type EndInterviewRequest = z.infer<typeof EndInterviewRequestSchema>

/**
 * Where the scorecard of an interview stands. `running` and `failed` only occur while the
 * interview is `evaluating`; a failed or interrupted evaluation is started again with another
 * `POST /interviews/:id/end`.
 */
export type EvaluationState =
  | { state: 'none' }
  | { state: 'running' }
  | { state: 'failed'; message: string }
  | { state: 'ready' }

/** `GET /interviews/:id`. */
export interface InterviewDetailDto {
  interview: InterviewDto
  turns: TurnDto[]
  evaluationState: EvaluationState
  /** The scorecard once `evaluationState` is `ready`; `null` before. */
  evaluation: InterviewScorecard | null
  /** Title of the problem the round was about, when it had one. */
  problemTitle: string | null
}

/** `POST /interviews/:id/end`. */
export interface EndInterviewResponse {
  interview: InterviewDto
  evaluationState: EvaluationState
}

/** One stored workspace state, for the report's timeline replay. */
export interface ReplaySnapshotDto {
  id: string
  revision: number
  createdAt: number
  /** A picture of the whiteboard is stored for this state (`GET .../snapshots/:id/whiteboard.png`). */
  whiteboardImage: boolean
  /** Hidden test cases carry pass/fail only. */
  state: WorkspaceState
}

/** `GET /interviews/:id/replay`. Oldest first. */
export interface ReplayDto {
  snapshots: ReplaySnapshotDto[]
}

// ── Problems ─────────────────────────────────────────────────────────────────

export const DIFFICULTIES = ['easy', 'medium', 'hard'] as const
export const DifficultySchema = z.enum(DIFFICULTIES)
export type Difficulty = z.infer<typeof DifficultySchema>

/** Public problem view. The interviewer guide and hidden test cases are deliberately absent. */
export interface ProblemDto {
  id: string
  roundType: z.infer<typeof RoundTypeSchema>
  slug: string
  title: string
  difficulty: Difficulty
  topics: string[]
  promptMarkdown: string
  /** Keyed by language id; each entry is one file of the starter project. */
  starterFiles: Record<string, { path: string; language: string; content: string }[]>
  /**
   * What "Run tests" can do for this problem; `null` for problems without a signature, which
   * can only be run with the candidate's own input. Never lists expected or hidden values.
   */
  tests: ProblemTestsInfo | null
  /** What the LLD tests and stress runs cover; `null` for every other problem. */
  lld: ProblemLldInfo | null
}

/** A low-level design problem's test surface. Test steps and expected values stay on the server. */
export interface ProblemLldInfo {
  className: string
  methods: { name: string; params: { name: string; type: string }[]; returns: string }[]
  /** Languages the facade tests cover. */
  languages: string[]
  /** Languages the stress scenarios cover (the ones with real threads). */
  stressLanguages: string[]
  testCount: number
  coreTestCount: number
  stressCount: number
}

export interface ProblemTestsInfo {
  params: { name: string; type: string }[]
  returns: string
  /** The first sample's arguments as a JSON array: the default for a custom run. */
  sampleInput: string
  sampleCount: number
  hasHiddenTests: boolean
  /** Languages the test harness covers. */
  languages: string[]
}

// ── Capabilities & blueprints (PRD §8.2) ─────────────────────────────────────

export interface ProviderCapability {
  id: string
  label: string
  /** Binary resolved and `--version` succeeded. */
  available: boolean
  path: string | null
  version: string | null
  /** `null` when the auth probe itself could not be read. */
  authenticated: boolean | null
  /** Actionable next step for the user; `null` when everything is fine. */
  hint: string | null
}

export interface ServiceCapability {
  url: string
  reachable: boolean
}

/** A model that runs in-process: ready when its files are on disk. */
export interface LocalModelCapability {
  engine: string
  ready: boolean
  /** The model file or folder the backend reads. */
  path: string
  /** Actionable next step when not ready; `null` when ready. */
  hint: string | null
}

export interface RuntimeCapabilities {
  checkedAt: number
  providers: ProviderCapability[]
  sandbox: ServiceCapability & { runtimeCount: number | null }
  stt: ServiceCapability
  tts: LocalModelCapability
  vad: LocalModelCapability
  /** Effective, non-secret addresses, shown in Settings for diagnosis. */
  endpoints: {
    bindHost: string
    backend: string
    frontend: string
    piston: string
    stt: string
  }
}

export interface RoundBlueprintDto {
  roundType: RoundType
  label: string
  initialPhase: string
  defaults: Record<string, unknown>
  /** JSON Schema of the round config, for schema-driven forms. */
  configSchema: Record<string, unknown>
}

// ── Settings ─────────────────────────────────────────────────────────────────

/** Stored settings. Unknown keys are stripped on read, so nothing else can leak out. */
export const SettingsSchema = z
  .object({
    defaultAiProviderId: AiProviderIdSchema.optional(),
    defaultAiModel: z.string().min(1).max(100).optional(),
    defaultVoice: VoiceSessionConfigSchema.optional(),
  })
  .strip()
export type Settings = z.infer<typeof SettingsSchema>

/** `PATCH /api/v1/settings` body. `null` clears `defaultAiModel`. Unknown keys are rejected. */
export const SettingsPatchSchema = z
  .object({
    defaultAiProviderId: AiProviderIdSchema.optional(),
    defaultAiModel: z.string().min(1).max(100).nullable().optional(),
    defaultVoice: VoiceSessionConfigSchema.optional(),
  })
  .strict()
export type SettingsPatch = z.infer<typeof SettingsPatchSchema>
