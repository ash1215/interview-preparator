// Deterministic provider for tests and offline development (PLAN P3.4). Output is scripted, and
// `gate` lets a test pause a turn at an exact point instead of relying on timing.
import {
  AiProviderError,
  type AiProviderId,
  type AiStreamEvent,
  type CreateSessionParams,
  type InterviewerAiProvider,
  type StreamTurnParams,
  type StructuredEvalParams,
  type WhiteboardDelivery,
} from './types'

export interface MockTurnScript {
  thinking?: string[]
  /** Text chunks, emitted in order as `text_delta` events. */
  chunks: string[]
  /** Emit an error after this many text chunks, instead of completing the turn. */
  failAfterChunks?: number
  failMessage?: string
  /** Completes the turn with this text instead of the joined chunks. */
  fullText?: string
  /** Awaited before each text chunk, so a test can pause the turn deterministically. */
  gate?: () => Promise<void>
}

export interface MockProviderOptions {
  id?: AiProviderId
  /** Mirrors the real provider, so a test sees the same whiteboard wording the user would. */
  whiteboardDelivery?: WhiteboardDelivery
  /** Chooses the script for each turn. `index` counts turns from 0 for this provider. */
  reply: (params: StreamTurnParams, index: number) => MockTurnScript
  /**
   * What `generateStructuredJson` returns, parsed through the caller's schema. A function is
   * called for every request with its zero-based index, so a test can answer differently the
   * second time; it may also throw to simulate a provider failure.
   */
  structuredReply?: unknown | ((params: StructuredEvalParams<unknown>, index: number) => unknown)
}

export class MockAiProvider implements InterviewerAiProvider {
  readonly id: AiProviderId
  readonly whiteboardDelivery: WhiteboardDelivery | undefined
  /** Every turn request, in order. Tests assert on this. */
  readonly turns: StreamTurnParams[] = []
  readonly sessions: CreateSessionParams[] = []
  /** Every structured-JSON request, in order. */
  readonly structuredCalls: StructuredEvalParams<unknown>[] = []
  readonly disposed: string[] = []
  private sessionCounter = 0

  constructor(private readonly options: MockProviderOptions) {
    this.id = options.id ?? 'mock'
    this.whiteboardDelivery = options.whiteboardDelivery
  }

  async createProviderSession(params: CreateSessionParams): Promise<string> {
    this.sessions.push(params)
    this.sessionCounter += 1
    return `mock-session-${this.sessionCounter}`
  }

  async *streamTurn(params: StreamTurnParams): AsyncIterable<AiStreamEvent> {
    const index = this.turns.length
    this.turns.push(params)
    const script = this.options.reply(params, index)
    if (params.signal?.aborted) return

    for (const thought of script.thinking ?? []) {
      yield { type: 'thinking_delta', delta: thought }
    }
    let emitted = 0
    for (const chunk of script.chunks) {
      if (script.failAfterChunks !== undefined && emitted >= script.failAfterChunks) {
        yield {
          type: 'error',
          code: 'AI_PROVIDER_CRASHED',
          message: script.failMessage ?? 'mock provider failed',
          recoverable: true,
        }
        return
      }
      if (script.gate) await script.gate()
      if (params.signal?.aborted) return
      emitted += 1
      yield { type: 'text_delta', delta: chunk }
    }
    if (script.failAfterChunks !== undefined && emitted >= script.failAfterChunks) {
      yield {
        type: 'error',
        code: 'AI_PROVIDER_CRASHED',
        message: script.failMessage ?? 'mock provider failed',
        recoverable: true,
      }
      return
    }
    yield {
      type: 'turn_complete',
      fullText: script.fullText ?? script.chunks.join(''),
    }
  }

  async generateStructuredJson<T>(params: StructuredEvalParams<T>): Promise<T> {
    const index = this.structuredCalls.length
    this.structuredCalls.push(params as StructuredEvalParams<unknown>)
    if (params.signal?.aborted) throw new Error('aborted')
    const reply = this.options.structuredReply
    const raw =
      typeof reply === 'function'
        ? (reply as (p: StructuredEvalParams<unknown>, i: number) => unknown)(
            params as StructuredEvalParams<unknown>,
            index,
          )
        : reply
    // Real providers report a value that fails `parse` as AI_OUTPUT_INVALID.
    try {
      return params.parse(raw)
    } catch {
      throw new AiProviderError(
        'AI_OUTPUT_INVALID',
        'Structured output did not match the schema',
        true,
      )
    }
  }

  async disposeSession(interviewId: string, _workspaceDir: string): Promise<void> {
    this.disposed.push(interviewId)
  }

  closeAllCalls = 0

  async closeAll(): Promise<void> {
    this.closeAllCalls += 1
  }
}
