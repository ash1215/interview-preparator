// Drizzle table definitions. These mirror `backend/migrations/*.sql`, which is what actually
// creates the database; `test/db/schema.test.ts` fails if the two drift apart.
import { index, integer, sqliteTable, text, unique } from 'drizzle-orm/sqlite-core'
import type {
  DimensionScore,
  ImprovementItem,
  RoundConfig,
  TestCaseResult,
  TimelineAnnotation,
  TurnMetrics,
  VoiceSessionConfig,
  VirtualFile,
} from '@ip/shared'

export interface StarterFile {
  path: string
  language: string
  content: string
}

export const problems = sqliteTable(
  'problems',
  {
    id: text('id').primaryKey(),
    roundType: text('round_type').notNull(),
    slug: text('slug').notNull().unique(),
    title: text('title').notNull(),
    difficulty: text('difficulty', { enum: ['easy', 'medium', 'hard'] }).notNull(),
    topics: text('topics_json', { mode: 'json' }).$type<string[]>().notNull(),
    promptMarkdown: text('prompt_markdown').notNull(),
    /** Keyed by language id, e.g. `python`, `java`. */
    starterFiles: text('starter_files_json', { mode: 'json' })
      .$type<Record<string, StarterFile[]>>()
      .notNull(),
    testHarness: text('test_harness_json', { mode: 'json' }).$type<unknown>(),
    interviewerGuideMd: text('interviewer_guide_md').notNull(),
  },
  (t) => [index('idx_problems_round_difficulty').on(t.roundType, t.difficulty)],
)

export const interviews = sqliteTable(
  'interviews',
  {
    id: text('id').primaryKey(),
    roundType: text('round_type').notNull(),
    status: text('status', {
      enum: ['initializing', 'active', 'paused', 'evaluating', 'completed', 'abandoned'],
    }).notNull(),
    problemId: text('problem_id').references(() => problems.id),
    customPrompt: text('custom_prompt'),
    config: text('config_json', { mode: 'json' }).$type<RoundConfig>().notNull(),
    aiProviderId: text('ai_provider_id').notNull(),
    aiModel: text('ai_model'),
    providerSessionId: text('provider_session_id').notNull(),
    voiceConfig: text('voice_config_json', { mode: 'json' }).$type<VoiceSessionConfig>().notNull(),
    currentPhase: text('current_phase').notNull(),
    twistInjected: integer('twist_injected', { mode: 'boolean' }).notNull().default(false),
    elapsedActiveMs: integer('elapsed_active_ms').notNull().default(0),
    lastResumedAt: integer('last_resumed_at'),
    createdAt: integer('created_at').notNull(),
    completedAt: integer('completed_at'),
  },
  (t) => [
    index('idx_interviews_created_at').on(t.createdAt),
    index('idx_interviews_status').on(t.status),
  ],
)

export const executionRuns = sqliteTable(
  'execution_runs',
  {
    id: text('id').primaryKey(),
    interviewId: text('interview_id')
      .notNull()
      .references(() => interviews.id, { onDelete: 'cascade' }),
    runKind: text('run_kind', {
      enum: ['custom_stdin', 'sample_tests', 'hidden_tests', 'concurrency_stress'],
    }).notNull(),
    runnerId: text('runner_id').notNull(),
    language: text('language').notNull(),
    verdict: text('verdict').notNull(),
    stdout: text('stdout').notNull(),
    stderr: text('stderr').notNull(),
    compileOutput: text('compile_output'),
    testResults: text('test_results_json', { mode: 'json' }).$type<TestCaseResult[]>(),
    durationMs: integer('duration_ms').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('idx_execution_runs_interview').on(t.interviewId, t.createdAt)],
)

export const workspaceSnapshots = sqliteTable(
  'workspace_snapshots',
  {
    id: text('id').primaryKey(),
    interviewId: text('interview_id')
      .notNull()
      .references(() => interviews.id, { onDelete: 'cascade' }),
    revision: integer('revision').notNull(),
    files: text('files_json', { mode: 'json' }).$type<Record<string, VirtualFile>>().notNull(),
    activeFilePath: text('active_file_path'),
    cursorLine: integer('cursor_line'),
    umlMermaid: text('uml_mermaid'),
    whiteboardElements: text('whiteboard_elements_json', { mode: 'json' }).$type<
      Record<string, unknown>[]
    >(),
    whiteboardSceneVersion: integer('whiteboard_scene_version'),
    whiteboardTopologyText: text('whiteboard_topology_text'),
    whiteboardImageRelpath: text('whiteboard_image_relpath'),
    notes: text('notes_json', { mode: 'json' }).$type<Record<string, string>>(),
    latestExecutionId: text('latest_execution_id').references(() => executionRuns.id, {
      onDelete: 'set null',
    }),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [unique().on(t.interviewId, t.revision)],
)

export const turns = sqliteTable(
  'turns',
  {
    id: text('id').primaryKey(),
    interviewId: text('interview_id')
      .notNull()
      .references(() => interviews.id, { onDelete: 'cascade' }),
    turnIndex: integer('turn_index').notNull(),
    role: text('role', { enum: ['interviewer', 'candidate', 'system'] }).notNull(),
    inputMode: text('input_mode', { enum: ['text', 'voice', 'system'] }).notNull(),
    contentText: text('content_text').notNull(),
    assembledPromptDebug: text('assembled_prompt_debug'),
    snapshotId: text('snapshot_id').references(() => workspaceSnapshots.id, {
      onDelete: 'set null',
    }),
    interrupted: integer('interrupted', { mode: 'boolean' }).notNull().default(false),
    metrics: text('metrics_json', { mode: 'json' }).$type<TurnMetrics>(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [unique().on(t.interviewId, t.turnIndex)],
)

export const evaluations = sqliteTable('evaluations', {
  interviewId: text('interview_id')
    .primaryKey()
    .references(() => interviews.id, { onDelete: 'cascade' }),
  hireSignal: text('hire_signal', {
    enum: ['strong_no_hire', 'no_hire', 'lean_no_hire', 'lean_hire', 'hire', 'strong_hire'],
  }).notNull(),
  overallScore: integer('overall_score').notNull(),
  executiveSummary: text('executive_summary').notNull(),
  dimensions: text('dimensions_json', { mode: 'json' }).$type<DimensionScore[]>().notNull(),
  strengths: text('strengths_json', { mode: 'json' }).$type<string[]>().notNull(),
  improvements: text('improvements_json', { mode: 'json' }).$type<ImprovementItem[]>().notNull(),
  timeline: text('timeline_moments_json', { mode: 'json' }).$type<TimelineAnnotation[]>().notNull(),
  referenceSolutionMd: text('reference_solution_md').notNull(),
  createdAt: integer('created_at').notNull(),
})

export const appSettings = sqliteTable('app_settings', {
  id: integer('id').primaryKey(),
  settings: text('settings_json', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
  updatedAt: integer('updated_at').notNull(),
})

export type ProblemRow = typeof problems.$inferSelect
export type NewProblem = typeof problems.$inferInsert
export type InterviewRow = typeof interviews.$inferSelect
export type NewInterview = typeof interviews.$inferInsert
export type ExecutionRunRow = typeof executionRuns.$inferSelect
export type NewExecutionRun = typeof executionRuns.$inferInsert
export type SnapshotRow = typeof workspaceSnapshots.$inferSelect
export type NewSnapshot = typeof workspaceSnapshots.$inferInsert
export type TurnRow = typeof turns.$inferSelect
export type NewTurn = typeof turns.$inferInsert
export type EvaluationRow = typeof evaluations.$inferSelect
export type NewEvaluation = typeof evaluations.$inferInsert
