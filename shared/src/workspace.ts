// Candidate workspace contracts: files, whiteboard, notes, execution results (DESIGN §7, §11).
import { z } from 'zod'

export const MAX_WORKSPACE_FILES = 30
export const MAX_FILE_BYTES = 256 * 1024
export const MAX_PATH_LENGTH = 200
export const MAX_NOTES_TABS = 16
export const MAX_NOTE_BYTES = 128 * 1024
export const MAX_WHITEBOARD_ELEMENTS = 5000

const SAFE_PATH = /^[a-zA-Z0-9_./-]+$/
/** Segments that would be unsafe as object keys or as path components. */
const FORBIDDEN_SEGMENTS = new Set(['', '.', '..', '__proto__', 'constructor', 'prototype'])

const utf8Bytes = (value: string): number => new TextEncoder().encode(value).length

/**
 * Relative POSIX path inside the interview workspace. Rejects absolute paths, `..`, empty or
 * `.` segments, backslashes, null bytes and anything outside `[a-zA-Z0-9_./-]`.
 * The backend must additionally re-check containment after `path.resolve` (DESIGN §11).
 */
export const WorkspacePathSchema = z
  .string()
  .min(1)
  .max(MAX_PATH_LENGTH)
  .refine((p) => SAFE_PATH.test(p), 'path may only contain letters, digits, "_", ".", "-" and "/"')
  .refine(
    (p) => p.split('/').every((segment) => !FORBIDDEN_SEGMENTS.has(segment)),
    'path must be relative and must not contain empty, ".", ".." or reserved segments',
  )
export type WorkspacePath = z.infer<typeof WorkspacePathSchema>

export const VirtualFileSchema = z.object({
  language: z.string().regex(/^[a-z0-9+#_-]{1,32}$/, 'invalid language id'),
  content: z.string().refine((c) => utf8Bytes(c) <= MAX_FILE_BYTES, {
    message: `file content exceeds ${MAX_FILE_BYTES} bytes`,
  }),
})
export type VirtualFile = z.infer<typeof VirtualFileSchema>

export const FilesRecordSchema = z
  .record(WorkspacePathSchema, VirtualFileSchema)
  .refine((files) => Object.keys(files).length <= MAX_WORKSPACE_FILES, {
    message: `a workspace holds at most ${MAX_WORKSPACE_FILES} files`,
  })

// ── Execution ────────────────────────────────────────────────────────────────

export const RUN_KINDS = [
  'custom_stdin',
  'sample_tests',
  'hidden_tests',
  'concurrency_stress',
] as const
export const RunKindSchema = z.enum(RUN_KINDS)
export type RunKind = z.infer<typeof RunKindSchema>

export const VERDICTS = [
  'ok',
  'Accepted',
  'Wrong Answer',
  'Compile Error',
  'Runtime Error',
  'TLE',
  'Race Detected',
] as const
export const VerdictSchema = z.enum(VERDICTS)
export type Verdict = z.infer<typeof VerdictSchema>

export const TestCaseResultSchema = z.object({
  name: z.string(),
  passed: z.boolean(),
  /** Hidden cases never include expected/actual in anything sent to the candidate UI. */
  hidden: z.boolean().default(false),
  expected: z.string().optional(),
  actual: z.string().optional(),
  error: z.string().optional(),
})
export type TestCaseResult = z.infer<typeof TestCaseResultSchema>

export const ExecutionResultSchema = z.object({
  id: z.string(),
  runKind: RunKindSchema,
  runnerId: z.string(),
  language: z.string(),
  verdict: VerdictSchema,
  stdout: z.string(),
  stderr: z.string(),
  compileOutput: z.string().optional(),
  testResults: z.array(TestCaseResultSchema).optional(),
  durationMs: z.number().int().nonnegative(),
  createdAt: z.number().int().nonnegative(),
})
export type ExecutionResult = z.infer<typeof ExecutionResultSchema>

// ── Workspace state and patches ──────────────────────────────────────────────

const NotesRecordSchema = z
  .record(
    z.string().regex(/^[a-z0-9_-]{1,40}$/),
    z.string().refine((n) => utf8Bytes(n) <= MAX_NOTE_BYTES, {
      message: `note exceeds ${MAX_NOTE_BYTES} bytes`,
    }),
  )
  .refine((notes) => Object.keys(notes).length <= MAX_NOTES_TABS, {
    message: `at most ${MAX_NOTES_TABS} note tabs`,
  })

/** Excalidraw elements are opaque here; the backend's parser extracts the semantic graph. */
const WhiteboardElementsSchema = z
  .array(z.record(z.string(), z.unknown()))
  .max(MAX_WHITEBOARD_ELEMENTS)

export const WorkspaceStateSchema = z.object({
  /** Monotonic; bumped by the server on every applied patch. */
  revision: z.number().int().nonnegative(),
  files: FilesRecordSchema,
  activeFilePath: WorkspacePathSchema.nullable(),
  cursorLine: z.number().int().positive().nullable(),
  umlMermaid: z.string().max(MAX_NOTE_BYTES).nullable(),
  whiteboardElements: WhiteboardElementsSchema.nullable(),
  whiteboardSceneVersion: z.number().int().nonnegative().nullable(),
  whiteboardTopologyText: z.string().nullable(),
  notes: NotesRecordSchema,
  latestExecution: ExecutionResultSchema.nullable(),
})
export type WorkspaceState = z.infer<typeof WorkspaceStateSchema>

/**
 * Partial update. `files` upserts; `deletedFiles` removes. Absent fields are untouched,
 * `null` clears nullable fields. The 30-file cap on the merged result is enforced by the
 * backend when applying the patch; the patch itself is bounded here.
 */
export const WorkspacePatchSchema = z.object({
  files: FilesRecordSchema.optional(),
  deletedFiles: z.array(WorkspacePathSchema).max(MAX_WORKSPACE_FILES).optional(),
  activeFilePath: WorkspacePathSchema.nullable().optional(),
  cursorLine: z.number().int().positive().nullable().optional(),
  umlMermaid: z.string().max(MAX_NOTE_BYTES).nullable().optional(),
  whiteboardElements: WhiteboardElementsSchema.nullable().optional(),
  whiteboardSceneVersion: z.number().int().nonnegative().nullable().optional(),
  notes: NotesRecordSchema.optional(),
})
export type WorkspacePatch = z.infer<typeof WorkspacePatchSchema>

export function emptyWorkspaceState(): WorkspaceState {
  return {
    revision: 0,
    files: {},
    activeFilePath: null,
    cursorLine: null,
    umlMermaid: null,
    whiteboardElements: null,
    whiteboardSceneVersion: null,
    whiteboardTopologyText: null,
    notes: {},
    latestExecution: null,
  }
}
