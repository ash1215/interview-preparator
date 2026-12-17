// Claude Code provider (DESIGN §6.2, PLAN P3.5, P3.6, P3.10).
// One warm `claude -p --input-format stream-json` process per interview, kept alive across turns.
// A new session uses `--session-id`. A session whose transcript exists on disk uses `--resume`, so
// a restarted server continues the same conversation. Read-only flags are fixed, not configurable.
import { spawn as nodeSpawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { runCommand, type CommandResult, type RunCommandOptions } from './cliRunner'
import { AsyncEventQueue } from './asyncQueue'
import {
  isRecord,
  modelArgs,
  parseJsonObject,
  parseJsonValue,
  requireUuid,
  stderrHint,
  toErrorEvent,
} from './common'
import { NdjsonLineReader } from './ndjsonStream'
import { realScheduler, type Scheduler } from '../util/scheduler'
import { resolveExecutable } from './resolveExecutable'
import { hasExited, TERM_GRACE_MS, terminateProcessGroup } from './processGroup'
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

export const CLAUDE_IDLE_MS = 15 * 60 * 1000
/** A scorecard reads a whole interview and writes a long answer, so this is generous. */
const STRUCTURED_TIMEOUT_MS = 300_000
/** Tools that can change files, run commands or reach the network. Denied for one-shot calls. */
/**
 * Without this flag `claude` loads every MCP connector from the user's account (mail, drive, issue
 * trackers...). Measured live: ~230k input tokens per session instead of ~2.5k, which made the
 * first reply take over a minute, forced auto-compaction, and left connector tools reachable by
 * the interviewer. The interviewer needs no MCP server, and none is passed with `--mcp-config`.
 */
const STRICT_MCP_ARGS = ['--strict-mcp-config'] as const

const READ_ONLY_DENY_LIST = 'Bash,Edit,Write,NotebookEdit,WebFetch,WebSearch,Task'
const STDERR_TAIL_CHARS = 1_000

export type { Scheduler }

export interface ClaudeProviderOptions {
  /** `IP_CLAUDE_BIN`: a bare name or a path. */
  bin: string
  resolveBin?: (bin: string) => Promise<string | null>
  spawn?: SpawnFn
  run?: (
    bin: string,
    args: readonly string[],
    timeoutMs: number,
    input?: string,
    options?: RunCommandOptions,
  ) => Promise<CommandResult>
  killGroup?: KillGroupFn
  /** Directory that contains `.claude/`. Tests point this at a temp dir. */
  homeDir?: string
  idleMs?: number
  scheduler?: Scheduler
  graceMs?: number
}

interface ActiveTurn {
  queue: AsyncEventQueue<AiStreamEvent>
  text: string
  finished: boolean
}

/** One live `claude` process and the turn it is serving. */
class ClaudeWorker {
  exited = false
  idleHandle: unknown = null
  private active: ActiveTurn | null = null
  private stderrTail = ''
  private readonly reader: NdjsonLineReader

  constructor(
    readonly child: SpawnedChild,
    readonly sessionId: string,
    private readonly onGone: () => void,
  ) {
    this.reader = new NdjsonLineReader((value) => this.onValue(value))
    child.stdout.on('data', (chunk: Buffer) => {
      this.reader.push(chunk)
      if (this.reader.error) {
        this.finish({
          type: 'error',
          code: 'AI_PROVIDER_ERROR',
          message: 'Claude CLI produced a line that was too long',
          recoverable: true,
        })
        void terminateProcessGroup(child)
      }
    })
    child.stdout.on('end', () => this.reader.end())
    child.stderr.on('data', (chunk: Buffer) => {
      this.stderrTail = (this.stderrTail + chunk.toString('utf8')).slice(-STDERR_TAIL_CHARS)
    })
    // A write after the process exited raises EPIPE here. The close handler reports the failure.
    child.stdin.on('error', () => undefined)
    child.on('error', (err: Error) => {
      this.exited = true
      this.finish(
        toErrorEvent(
          new AiProviderError(
            'AI_PROVIDER_UNAVAILABLE',
            `Claude CLI could not be started: ${err.message}`,
            true,
          ),
        ),
      )
      this.onGone()
    })
    child.on('close', (code: number | null, signal: NodeJS.Signals | null) => {
      this.exited = true
      this.finish({
        type: 'error',
        code: 'AI_PROVIDER_CRASHED',
        message: `Claude CLI stopped before the reply finished (${signal ?? `exit ${code}`}).${stderrHint(this.stderrTail)}`,
        recoverable: true,
      })
      this.onGone()
    })
  }

  isBusy(): boolean {
    return this.active !== null && !this.active.finished
  }

  beginTurn(ndjsonLine: string): ActiveTurn {
    const turn: ActiveTurn = { queue: new AsyncEventQueue(), text: '', finished: false }
    this.active = turn
    this.child.stdin.write(ndjsonLine)
    return turn
  }

  endInput(): void {
    this.child.stdin.end()
  }

  private onValue(value: unknown): void {
    const turn = this.active
    if (!turn || turn.finished || !isRecord(value)) return
    if (value.type === 'stream_event' && isRecord(value.event)) {
      const event = value.event
      if (event.type !== 'content_block_delta' || !isRecord(event.delta)) return
      const delta = event.delta
      if (delta.type === 'text_delta' && typeof delta.text === 'string') {
        turn.text += delta.text
        turn.queue.push({ type: 'text_delta', delta: delta.text })
      } else if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string') {
        turn.queue.push({ type: 'thinking_delta', delta: delta.thinking })
      }
      return
    }
    if (value.type === 'result') {
      const resultText = typeof value.result === 'string' ? value.result : ''
      if (value.is_error === true) {
        this.finish({
          type: 'error',
          code: 'AI_PROVIDER_ERROR',
          message: resultText || 'Claude CLI reported an error',
          recoverable: true,
        })
        return
      }
      this.finish({ type: 'turn_complete', fullText: resultText || turn.text })
    }
  }

  /** Ends the active turn with `event`. Later events for the same turn are ignored. */
  private finish(event: AiStreamEvent): void {
    const turn = this.active
    if (!turn || turn.finished) return
    turn.finished = true
    turn.queue.push(event)
    turn.queue.close()
  }
}

export class ClaudeCliProvider implements InterviewerAiProvider {
  readonly id = 'claude-cli'
  private readonly workers = new Map<string, ClaudeWorker>()
  private readonly resolveBin: (bin: string) => Promise<string | null>
  private readonly spawnProcess: SpawnFn
  private readonly run: NonNullable<ClaudeProviderOptions['run']>
  private readonly killGroup: KillGroupFn | undefined
  private readonly homeDir: string
  private readonly idleMs: number
  private readonly scheduler: Scheduler
  private readonly graceMs: number

  constructor(private readonly options: ClaudeProviderOptions) {
    this.resolveBin = options.resolveBin ?? ((bin) => resolveExecutable(bin))
    this.spawnProcess = options.spawn ?? (nodeSpawn as unknown as SpawnFn)
    this.run = options.run ?? runCommand
    this.killGroup = options.killGroup
    this.homeDir = options.homeDir ?? homedir()
    this.idleMs = options.idleMs ?? CLAUDE_IDLE_MS
    this.scheduler = options.scheduler ?? realScheduler
    this.graceMs = options.graceMs ?? TERM_GRACE_MS
  }

  async createProviderSession(_params: CreateSessionParams): Promise<string> {
    // Claude creates its transcript on the first turn, so the UUID can be chosen up front.
    return randomUUID()
  }

  async *streamTurn(params: StreamTurnParams): AsyncIterable<AiStreamEvent> {
    if (params.signal?.aborted) return
    let worker: ClaudeWorker
    try {
      worker = await this.acquireWorker(params)
    } catch (err) {
      yield toErrorEvent(err)
      return
    }

    let turn: ActiveTurn
    try {
      turn = worker.beginTurn(buildUserLine(params))
    } catch (err) {
      yield toErrorEvent(err)
      await this.retire(worker, params.interviewId)
      return
    }
    let aborted = false
    const onAbort = (): void => {
      aborted = true
      turn.queue.close()
    }
    params.signal?.addEventListener('abort', onAbort, { once: true })
    try {
      for (;;) {
        const next = await turn.queue.next()
        if (next.done || aborted) break
        yield next.value
      }
    } finally {
      params.signal?.removeEventListener('abort', onAbort)
      if (aborted || !turn.finished) {
        // Abort, an early return by the consumer, or a dead process. A half-read stream would
        // leak into the next turn, so the worker is killed. The next turn resumes the session.
        await this.retire(worker, params.interviewId)
      } else {
        this.touch(worker)
      }
    }
  }

  async generateStructuredJson<T>(params: StructuredEvalParams<T>): Promise<T> {
    // A one-shot call must not share the session with a live worker.
    await this.disposeSession(params.interviewId, params.workspaceDir)
    const bin = await this.requireBin()
    const sessionId = requireUuid(params.providerSessionId)
    // `--tools ""` would stop the CLI from returning structured output (it hangs), so writes and
    // network are denied by name instead. Plan mode still applies on top of that.
    const args = [
      '-p',
      '--output-format',
      'json',
      (await this.hasTranscript(sessionId)) ? '--resume' : '--session-id',
      sessionId,
      '--permission-mode',
      'plan',
      '--disallowed-tools',
      READ_ONLY_DENY_LIST,
      '--disable-slash-commands',
      ...STRICT_MCP_ARGS,
      '--json-schema',
      JSON.stringify(params.jsonSchema),
      ...modelArgs(params.model),
    ]
    // `--resume` finds a session by the directory it was started in, which is the workspace.
    const res = await this.run(bin, args, STRUCTURED_TIMEOUT_MS, params.prompt, {
      cwd: params.workspaceDir,
    })
    if (res.timedOut || res.exitCode !== 0) {
      const detail = (res.stderr || res.stdout).trim().slice(0, 300)
      throw new AiProviderError(
        'AI_PROVIDER_ERROR',
        `Claude CLI structured call ${res.timedOut ? 'timed out' : `failed (exit ${res.exitCode ?? 'none'})`}${detail ? `: ${detail}` : ''}`,
        true,
      )
    }
    const envelope = parseJsonObject(res.stdout)
    if (!envelope || envelope.is_error === true) {
      throw new AiProviderError('AI_PROVIDER_ERROR', 'Claude CLI returned an error envelope', true)
    }
    const raw =
      envelope.structured_output ??
      (typeof envelope.result === 'string' ? parseJsonValue(envelope.result) : undefined)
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
    const worker = this.workers.get(interviewId)
    if (worker) await this.retire(worker, interviewId)
  }

  /** Ends every warm worker. Called on server shutdown so no `claude` outlives the server. */
  async closeAll(): Promise<void> {
    const entries = [...this.workers.entries()]
    await Promise.all(entries.map(([id, worker]) => this.retire(worker, id)))
  }

  /** Live warm workers. Used by diagnostics and tests. */
  get workerCount(): number {
    return this.workers.size
  }

  private async acquireWorker(params: StreamTurnParams): Promise<ClaudeWorker> {
    const existing = this.workers.get(params.interviewId)
    if (existing && !existing.exited && existing.sessionId === params.providerSessionId) {
      this.touch(existing)
      return existing
    }
    if (existing) await this.retire(existing, params.interviewId)

    const bin = await this.requireBin()
    const sessionId = requireUuid(params.providerSessionId)
    const resume = await this.hasTranscript(sessionId)
    const args = [
      '-p',
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--include-partial-messages',
      '--verbose',
      resume ? '--resume' : '--session-id',
      sessionId,
      '--permission-mode',
      'plan',
      '--tools',
      'Read',
      '--disable-slash-commands',
      ...STRICT_MCP_ARGS,
      '--system-prompt',
      params.systemPrompt,
      ...modelArgs(params.model),
    ]
    const child = this.spawnProcess(bin, args, {
      cwd: params.workspaceDir,
      detached: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    const worker: ClaudeWorker = new ClaudeWorker(child, sessionId, () => {
      if (this.workers.get(params.interviewId) === worker) this.workers.delete(params.interviewId)
      if (worker.idleHandle !== null) this.scheduler.clear(worker.idleHandle)
      worker.idleHandle = null
    })
    this.workers.set(params.interviewId, worker)
    this.touch(worker)
    return worker
  }

  private touch(worker: ClaudeWorker): void {
    if (worker.idleHandle !== null) this.scheduler.clear(worker.idleHandle)
    worker.idleHandle = this.scheduler.set(() => {
      worker.idleHandle = null
      if (worker.isBusy()) {
        this.touch(worker)
        return
      }
      // Closing stdin makes `claude` exit cleanly. The next turn resumes with `--resume`.
      worker.endInput()
    }, this.idleMs)
  }

  private async retire(worker: ClaudeWorker, interviewId: string): Promise<void> {
    if (this.workers.get(interviewId) === worker) this.workers.delete(interviewId)
    if (worker.idleHandle !== null) {
      this.scheduler.clear(worker.idleHandle)
      worker.idleHandle = null
    }
    if (!hasExited(worker.child)) {
      await terminateProcessGroup(worker.child, {
        graceMs: this.graceMs,
        killGroup: this.killGroup,
      })
    }
  }

  private async requireBin(): Promise<string> {
    const found = await this.resolveBin(this.options.bin)
    if (!found) {
      throw new AiProviderError(
        'AI_PROVIDER_UNAVAILABLE',
        `Claude CLI was not found. Install it or set IP_CLAUDE_BIN (checked "${this.options.bin}").`,
        true,
      )
    }
    return found
  }

  /** True when `<home>/.claude/projects/<dir>/<sessionId>.jsonl` exists (DESIGN §6.2). */
  private async hasTranscript(sessionId: string): Promise<boolean> {
    const projects = path.join(this.homeDir, '.claude', 'projects')
    let dirs: string[]
    try {
      dirs = await readdir(projects)
    } catch {
      return false
    }
    for (const dir of dirs) {
      try {
        if ((await stat(path.join(projects, dir, `${sessionId}.jsonl`))).isFile()) return true
      } catch {
        // Not in this project directory. Keep looking.
      }
    }
    return false
  }
}

function buildUserLine(params: StreamTurnParams): string {
  const content: unknown[] = [{ type: 'text', text: params.userPrompt }]
  for (const attachment of params.attachments ?? []) content.push(imageBlock(attachment))
  return `${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`
}

function imageBlock(attachment: TurnAttachment): unknown {
  return {
    type: 'image',
    source: { type: 'base64', media_type: attachment.mimeType, data: attachment.base64Data },
  }
}
