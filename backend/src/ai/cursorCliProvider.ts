// Cursor Agent provider (DESIGN §6.3, PLAN P3.7, P3.8, P3.10).
// Each turn spawns `cursor-agent -p --resume <chatId>` in ask mode. The prompt goes over stdin, not
// argv, because a candidate's workspace can exceed the OS argument limit. Partial output is
// de-duplicated with the rule in cursorStreamDedupe.ts. Persona and rules live in
// `<session root>/.cursor/rules/interviewer.mdc`, and whiteboard images in `<session root>/.context/`.
import { spawn as nodeSpawn } from 'node:child_process'
import path from 'node:path'
import { runCommand, type CommandResult } from './cliRunner'
import { AsyncEventQueue } from './asyncQueue'
import {
  isRecord,
  modelArgs,
  parseJsonObject,
  requireUuid,
  stderrHint,
  toErrorEvent,
  writeFileAtomic,
} from './common'
import { resolveExecutable } from './resolveExecutable'
import { stopWorkerDaemonsFor, type DaemonDeps } from './cursorDaemons'
import { NdjsonLineReader } from './ndjsonStream'
import { hasExited, TERM_GRACE_MS, terminateProcessGroup } from './processGroup'
import { extractCursorTextDelta, extractCursorThinkingDelta } from './cursorStreamDedupe'
import {
  AiProviderError,
  type AiStreamEvent,
  type CreateSessionParams,
  type InterviewerAiProvider,
  type KillGroupFn,
  type SpawnFn,
  type SpawnedChild,
  type StreamTurnParams,
  type StructuredEvalParams,
  type TurnAttachment,
} from './types'

const CHAT_TIMEOUT_MS = 30_000
/** A scorecard reads a whole interview and writes a long answer, so this is generous. */
const STRUCTURED_TIMEOUT_MS = 300_000
const STDERR_TAIL_CHARS = 1_000
const CHAT_ID_PATTERN = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
const IMAGE_FILE_PATTERN = /^[A-Za-z0-9_-]{1,64}\.(png|jpe?g)$/
const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/
const STRUCTURED_ATTEMPTS = 2

export interface CursorProviderOptions {
  /** `IP_CURSOR_AGENT_BIN`: a bare name or a path. */
  bin: string
  resolveBin?: (bin: string) => Promise<string | null>
  spawn?: SpawnFn
  run?: (
    bin: string,
    args: readonly string[],
    timeoutMs: number,
    input?: string,
  ) => Promise<CommandResult>
  killGroup?: KillGroupFn
  graceMs?: number
  /** Overrides how the per-workspace worker daemons are found and stopped. Tests use this. */
  daemons?: DaemonDeps
}

export const INTERVIEWER_RULE_PATH = path.join('.cursor', 'rules', 'interviewer.mdc')

export function renderInterviewerRule(systemPrompt: string): string {
  return [
    '---',
    'description: Core AI interviewer persona and strict non-spoiler rules',
    'alwaysApply: true',
    '---',
    systemPrompt,
    '',
  ].join('\n')
}

export class CursorCliProvider implements InterviewerAiProvider {
  readonly id = 'cursor-cli'
  readonly whiteboardDelivery = 'file' as const
  private readonly activeTurns = new Map<string, SpawnedChild>()
  /** Every session root this process has used. `closeAll` stops their daemons. */
  private readonly sessionRoots = new Set<string>()
  private readonly resolveBin: (bin: string) => Promise<string | null>
  private readonly spawnProcess: SpawnFn
  private readonly run: NonNullable<CursorProviderOptions['run']>
  private readonly killGroup: KillGroupFn | undefined
  private readonly graceMs: number
  private readonly daemonDeps: DaemonDeps

  constructor(private readonly options: CursorProviderOptions) {
    this.resolveBin = options.resolveBin ?? ((bin) => resolveExecutable(bin))
    this.spawnProcess = options.spawn ?? (nodeSpawn as unknown as SpawnFn)
    this.run = options.run ?? runCommand
    this.killGroup = options.killGroup
    this.graceMs = options.graceMs ?? TERM_GRACE_MS
    this.daemonDeps = { ...options.daemons, graceMs: options.daemons?.graceMs ?? this.graceMs }
  }

  async createProviderSession(params: CreateSessionParams): Promise<string> {
    this.sessionRoots.add(params.workspaceDir)
    await writeInterviewerRule(params.workspaceDir, params.systemPrompt)
    const bin = await this.requireBin()
    const res = await this.run(bin, ['create-chat'], CHAT_TIMEOUT_MS)
    if (res.timedOut || res.exitCode !== 0) {
      throw new AiProviderError(
        'AI_PROVIDER_UNAVAILABLE',
        `cursor-agent create-chat failed (exit ${res.exitCode ?? 'none'}). Run "cursor-agent login" if this persists.`,
        true,
      )
    }
    const match = CHAT_ID_PATTERN.exec(res.stdout)
    if (!match) {
      throw new AiProviderError(
        'AI_PROVIDER_ERROR',
        'cursor-agent create-chat returned no chat id',
        true,
      )
    }
    return match[0].toLowerCase()
  }

  async *streamTurn(params: StreamTurnParams): AsyncIterable<AiStreamEvent> {
    if (params.signal?.aborted) return
    this.sessionRoots.add(params.workspaceDir)
    let child: SpawnedChild
    try {
      const bin = await this.requireBin()
      requireUuid(params.providerSessionId)
      await writeInterviewerRule(params.workspaceDir, params.systemPrompt)
      await writeAttachments(params.workspaceDir, params.attachments ?? [])
      child = this.spawnProcess(bin, turnArgs(params), {
        cwd: params.workspaceDir,
        detached: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      })
    } catch (err) {
      yield toErrorEvent(err)
      return
    }

    const queue = new AsyncEventQueue<AiStreamEvent>()
    const turn = readTurn(child, queue, params.userPrompt)
    this.activeTurns.set(params.interviewId, child)
    let aborted = false
    const onAbort = (): void => {
      aborted = true
      queue.close()
    }
    params.signal?.addEventListener('abort', onAbort, { once: true })
    try {
      for (;;) {
        const next = await queue.next()
        if (next.done || aborted) break
        yield next.value
      }
    } finally {
      params.signal?.removeEventListener('abort', onAbort)
      if (this.activeTurns.get(params.interviewId) === child)
        this.activeTurns.delete(params.interviewId)
      if (aborted || !turn.finished()) {
        // The turn process is the whole cost of a turn. Killing its group also stops any helper
        // it started, so nothing from an abandoned turn keeps running.
        await terminateProcessGroup(child, { graceMs: this.graceMs, killGroup: this.killGroup })
      }
    }
  }

  async generateStructuredJson<T>(params: StructuredEvalParams<T>): Promise<T> {
    // Only the turn in flight is ended. The daemon is kept, so the one-shot call does not cold-start.
    this.sessionRoots.add(params.workspaceDir)
    await this.endTurn(params.interviewId)
    const bin = await this.requireBin()
    const chatId = requireUuid(params.providerSessionId)
    const args = [
      '-p',
      '--resume',
      chatId,
      '--workspace',
      params.workspaceDir,
      '--trust',
      '--mode',
      'ask',
      '--output-format',
      'json',
      ...modelArgs(params.model),
    ]
    const schemaText = JSON.stringify(params.jsonSchema)
    let prompt = `${params.prompt}\n\nRespond with only one JSON object that matches this JSON Schema. No prose, no code fences:\n${schemaText}`
    let lastIssue = 'no attempt made'
    for (let attempt = 0; attempt < STRUCTURED_ATTEMPTS; attempt += 1) {
      const res = await this.run(bin, args, STRUCTURED_TIMEOUT_MS, prompt)
      if (res.timedOut || res.exitCode !== 0) {
        throw new AiProviderError(
          'AI_PROVIDER_ERROR',
          `cursor-agent structured call failed (exit ${res.exitCode ?? 'none'})`,
          true,
        )
      }
      const envelope = parseJsonObject(res.stdout)
      if (!envelope || envelope.is_error === true) {
        throw new AiProviderError(
          'AI_PROVIDER_ERROR',
          'cursor-agent returned an error envelope',
          true,
        )
      }
      const text = typeof envelope.result === 'string' ? envelope.result : ''
      try {
        return params.parse(JSON.parse(extractJsonObjectText(text)))
      } catch (err) {
        lastIssue = err instanceof Error ? err.message : 'not valid JSON'
        prompt = `${params.prompt}\n\nYour previous answer was invalid (${lastIssue.slice(0, 200)}). Respond with only one valid JSON object that matches the schema:\n${schemaText}`
      }
    }
    throw new AiProviderError(
      'AI_OUTPUT_INVALID',
      `Structured output was invalid after retry: ${lastIssue}`,
      true,
    )
  }

  /**
   * Ends the turn in flight for this interview, then stops the workspace's Cursor daemon. Called on
   * interview delete. The daemon is stopped only here, not after each turn, to keep turns fast.
   */
  async disposeSession(interviewId: string, workspaceDir: string): Promise<void> {
    await this.endTurn(interviewId)
    await stopWorkerDaemonsFor(workspaceDir, this.daemonDeps)
  }

  /** Ends every turn in flight and stops the daemon of every workspace this process used. */
  async closeAll(): Promise<void> {
    await Promise.all([...this.activeTurns.keys()].map((id) => this.endTurn(id)))
    for (const root of this.sessionRoots) {
      await stopWorkerDaemonsFor(root, this.daemonDeps)
    }
  }

  private async endTurn(interviewId: string): Promise<void> {
    const child = this.activeTurns.get(interviewId)
    if (!child) return
    this.activeTurns.delete(interviewId)
    if (!hasExited(child)) {
      await terminateProcessGroup(child, { graceMs: this.graceMs, killGroup: this.killGroup })
    }
  }

  private async requireBin(): Promise<string> {
    const found = await this.resolveBin(this.options.bin)
    if (!found) {
      throw new AiProviderError(
        'AI_PROVIDER_UNAVAILABLE',
        `cursor-agent was not found. Install it or set IP_CURSOR_AGENT_BIN (checked "${this.options.bin}").`,
        true,
      )
    }
    return found
  }
}

function turnArgs(params: StreamTurnParams): string[] {
  return [
    '-p',
    '--resume',
    requireUuid(params.providerSessionId),
    '--workspace',
    params.workspaceDir,
    '--trust',
    '--mode',
    'ask',
    '--output-format',
    'stream-json',
    '--stream-partial-output',
    ...modelArgs(params.model),
  ]
}

/** Attaches the stream to a child and feeds events into `queue`. Returns a view of its state. */
function readTurn(
  child: SpawnedChild,
  queue: AsyncEventQueue<AiStreamEvent>,
  userPrompt: string,
): { finished: () => boolean } {
  let text = ''
  let finished = false
  let stderrTail = ''
  const finish = (event: AiStreamEvent): void => {
    if (finished) return
    finished = true
    queue.push(event)
    queue.close()
  }
  const reader = new NdjsonLineReader((value) => {
    if (finished || !isRecord(value)) return
    const thinking = extractCursorThinkingDelta(value)
    if (thinking !== null) {
      queue.push({ type: 'thinking_delta', delta: thinking })
      return
    }
    const delta = extractCursorTextDelta(value)
    if (delta !== null) {
      text += delta
      queue.push({ type: 'text_delta', delta })
      return
    }
    if (value.type === 'result') {
      const resultText = typeof value.result === 'string' ? value.result : ''
      if (value.is_error === true) {
        finish({
          type: 'error',
          code: 'AI_PROVIDER_ERROR',
          message: resultText || 'cursor-agent reported an error',
          recoverable: true,
        })
        return
      }
      finish({ type: 'turn_complete', fullText: resultText || text })
    }
  })

  child.stdout.on('data', (chunk: Buffer) => {
    reader.push(chunk)
    if (reader.error) {
      finish({
        type: 'error',
        code: 'AI_PROVIDER_ERROR',
        message: 'cursor-agent produced a line that was too long',
        recoverable: true,
      })
      void terminateProcessGroup(child)
    }
  })
  child.stdout.on('end', () => reader.end())
  child.stderr.on('data', (chunk: Buffer) => {
    stderrTail = (stderrTail + chunk.toString('utf8')).slice(-STDERR_TAIL_CHARS)
  })
  child.stdin.on('error', () => undefined)
  child.on('error', (err: Error) => {
    finish(
      toErrorEvent(
        new AiProviderError(
          'AI_PROVIDER_UNAVAILABLE',
          `cursor-agent could not be started: ${err.message}`,
          true,
        ),
      ),
    )
  })
  child.on('close', (code: number | null, signal: NodeJS.Signals | null) => {
    finish({
      type: 'error',
      code: 'AI_PROVIDER_CRASHED',
      message: `cursor-agent stopped before the reply finished (${signal ?? `exit ${code}`}).${stderrHint(stderrTail)}`,
      recoverable: true,
    })
  })
  child.stdin.end(userPrompt)
  return { finished: () => finished }
}

async function writeInterviewerRule(sessionRoot: string, systemPrompt: string): Promise<void> {
  await writeFileAtomic(
    path.join(sessionRoot, INTERVIEWER_RULE_PATH),
    renderInterviewerRule(systemPrompt),
  )
}

async function writeAttachments(
  sessionRoot: string,
  attachments: readonly TurnAttachment[],
): Promise<void> {
  for (const attachment of attachments) {
    if (
      !IMAGE_FILE_PATTERN.test(attachment.fileName) ||
      !BASE64_PATTERN.test(attachment.base64Data)
    ) {
      throw new AiProviderError('AI_PROVIDER_ERROR', 'Attachment is not allowed', false)
    }
    await writeFileAtomic(
      path.join(sessionRoot, '.context', attachment.fileName),
      Buffer.from(attachment.base64Data, 'base64'),
    )
  }
}

/** The outermost `{...}` in `text`, or an empty string when there is none. */
function extractJsonObjectText(text: string): string {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  return start === -1 || end <= start ? '' : text.slice(start, end + 1)
}
