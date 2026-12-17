// Provider-neutral contracts for interviewer AI (DESIGN §6, PLAN P3.1). Providers hide their CLI
// details behind these types, so the turn coordinator never learns about stream-json or NDJSON.
import type { EventEmitter } from 'node:events'
import type { Readable, Writable } from 'node:stream'

export type AiProviderId = string

export const AI_ERROR_CODES = [
  'AI_PROVIDER_ERROR', // the model or CLI reported a failure for this turn
  'AI_PROVIDER_CRASHED', // the CLI exited before finishing the turn
  'AI_PROVIDER_UNAVAILABLE', // the CLI is missing or cannot be started
  'AI_OUTPUT_INVALID', // structured output did not match the schema
] as const
export type AiErrorCode = (typeof AI_ERROR_CODES)[number]

/** A non-text input. Claude receives it inline as base64; Cursor reads it from a file. */
export interface TurnAttachment {
  kind: 'image'
  mimeType: 'image/png' | 'image/jpeg'
  base64Data: string
  /** Safe file name written under `<workspace>/.context/` for providers that read files. */
  fileName: string
}

export interface CreateSessionParams {
  interviewId: string
  workspaceDir: string
  systemPrompt: string
}

export interface StreamTurnParams {
  interviewId: string
  providerSessionId: string
  workspaceDir: string
  systemPrompt: string
  /** The fully assembled `<interview_turn>` envelope (built by the prompt assembler in Phase 4). */
  userPrompt: string
  attachments?: readonly TurnAttachment[]
  model?: string
  signal?: AbortSignal
}

export interface StructuredEvalParams<T> {
  interviewId: string
  providerSessionId: string
  workspaceDir: string
  prompt: string
  jsonSchema: Record<string, unknown>
  /** Validates the raw structured value. Throws when it does not match the expected shape. */
  parse: (raw: unknown) => T
  model?: string
  signal?: AbortSignal
}

/**
 * Stream events for one turn. A turn ends with exactly one `turn_complete` or `error`. An abort
 * ends the stream without either event, because the caller asked for it.
 */
export type AiStreamEvent =
  | { type: 'thinking_delta'; delta: string }
  | { type: 'text_delta'; delta: string }
  | { type: 'turn_complete'; fullText: string }
  | { type: 'error'; code: AiErrorCode; message: string; recoverable: boolean }

/**
 * How a whiteboard picture reaches the model. `inline` sends it in the request (Claude). `file`
 * means the model must open the saved file (Cursor reads files, not inline images).
 */
export type WhiteboardDelivery = 'inline' | 'file'

export interface InterviewerAiProvider {
  readonly id: AiProviderId
  /** Defaults to `inline` when a provider does not set it. */
  readonly whiteboardDelivery?: WhiteboardDelivery
  createProviderSession(params: CreateSessionParams): Promise<string>
  streamTurn(params: StreamTurnParams): AsyncIterable<AiStreamEvent>
  generateStructuredJson<T>(params: StructuredEvalParams<T>): Promise<T>
  /**
   * Ends everything the provider runs for this interview: a warm process, a turn in flight, and
   * (Cursor) the per-workspace daemon. Safe to call when nothing exists. `workspaceDir` is passed
   * so cleanup still works after a server restart, when the provider has no in-memory state.
   */
  disposeSession(interviewId: string, workspaceDir: string): Promise<void>
  /** Ends everything this provider started, for every interview. Called on server shutdown. */
  closeAll(): Promise<void>
}

/** Thrown by providers for failures that happen before a stream starts. */
export class AiProviderError extends Error {
  constructor(
    readonly code: AiErrorCode,
    message: string,
    readonly recoverable: boolean,
  ) {
    super(message)
    this.name = 'AiProviderError'
  }
}

/** The subset of `ChildProcess` the providers use. Tests substitute a fake that matches it. */
export interface SpawnedChild extends EventEmitter {
  readonly pid?: number
  readonly exitCode: number | null
  readonly signalCode: NodeJS.Signals | null
  readonly stdin: Writable
  readonly stdout: Readable
  readonly stderr: Readable
  kill(signal?: NodeJS.Signals | number): boolean
}

export type SpawnFn = (
  command: string,
  args: readonly string[],
  options: {
    cwd: string
    detached: boolean
    stdio: ['pipe', 'pipe', 'pipe']
    env?: NodeJS.ProcessEnv
  },
) => SpawnedChild

/** Signals a whole process group. Injected so tests never signal real processes. */
export type KillGroupFn = (pid: number, signal: NodeJS.Signals) => void
