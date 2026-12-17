// Fakes for frontend tests: a scriptable WebSocket, manual timers, and data builders.
import type {
  InterviewDetailDto,
  InterviewDto,
  InterviewScorecard,
  InterviewSummaryDto,
  ReplaySnapshotDto,
  TurnDto,
  WorkspaceState,
  WsClientMessage,
  WsServerMessage,
} from '@ip/shared'
import { emptyWorkspaceState } from '@ip/shared'
import type { RecoveryEvents, SocketLike, TimerApi } from '../services/interviewSocket'

/** A WebSocket the test drives by hand. */
export class FakeSocket implements SocketLike {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSED = 3

  readyState = FakeSocket.CONNECTING
  binaryType = 'blob'
  onopen: ((event: Event) => unknown) | null = null
  onmessage: ((event: MessageEvent) => unknown) | null = null
  onclose: ((event: CloseEvent) => unknown) | null = null
  onerror: ((event: Event) => unknown) | null = null
  readonly sent: string[] = []
  /** Binary frames the client sent (microphone audio), copied. */
  readonly sentBinary: Uint8Array[] = []
  closedByClient = false

  constructor(readonly url: string) {}

  send(data: string | ArrayBufferView): void {
    if (typeof data === 'string') this.sent.push(data)
    else this.sentBinary.push(new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice())
  }

  close(): void {
    this.closedByClient = true
    this.readyState = FakeSocket.CLOSED
  }

  /** Messages the client sent, parsed. */
  get messages(): WsClientMessage[] {
    return this.sent.map((s) => JSON.parse(s) as WsClientMessage)
  }

  // ── Test controls ──────────────────────────────────────────────────────────

  open(): void {
    this.readyState = FakeSocket.OPEN
    this.onopen?.(new Event('open'))
  }

  receive(message: WsServerMessage): void {
    this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(message) }))
  }

  receiveRaw(data: unknown): void {
    this.onmessage?.(new MessageEvent('message', { data }))
  }

  /** The server or network ended the connection. */
  drop(code = 1006): void {
    this.readyState = FakeSocket.CLOSED
    this.onclose?.(new CloseEvent('close', { code }))
  }
}

/** Creates `FakeSocket`s and remembers them, newest last. */
export class FakeSocketFactory {
  readonly sockets: FakeSocket[] = []
  readonly create = (url: string): FakeSocket => {
    const socket = new FakeSocket(url)
    this.sockets.push(socket)
    return socket
  }
  get last(): FakeSocket {
    const socket = this.sockets[this.sockets.length - 1]
    if (!socket) throw new Error('no socket was created')
    return socket
  }
}

export class ManualTimers implements TimerApi {
  private nextHandle = 1
  private readonly timers = new Map<number, { fn: () => void; ms: number }>()

  set(fn: () => void, ms: number): number {
    const handle = this.nextHandle++
    this.timers.set(handle, { fn, ms })
    return handle
  }

  clear(handle: unknown): void {
    this.timers.delete(handle as number)
  }

  get delays(): number[] {
    return [...this.timers.values()].map((t) => t.ms)
  }

  get pending(): number {
    return this.timers.size
  }

  /** Fires the oldest timer set with exactly `ms`, leaving the others. */
  fireWithDelay(ms: number): boolean {
    for (const [handle, timer] of this.timers) {
      if (timer.ms !== ms) continue
      this.timers.delete(handle)
      timer.fn()
      return true
    }
    return false
  }

  fireNext(): boolean {
    const first = this.timers.entries().next()
    if (first.done) return false
    const [handle, timer] = first.value
    this.timers.delete(handle)
    timer.fn()
    return true
  }
}

/** Recovery events the test fires by hand. */
export class ManualRecovery implements RecoveryEvents {
  private readonly handlers = new Set<() => void>()
  subscribe(handler: () => void): () => void {
    this.handlers.add(handler)
    return () => this.handlers.delete(handler)
  }
  get subscribers(): number {
    return this.handlers.size
  }
  fire(): void {
    for (const handler of [...this.handlers]) handler()
  }
}

// ── Data builders ────────────────────────────────────────────────────────────

export function makeSummary(overrides: Partial<InterviewSummaryDto> = {}): InterviewSummaryDto {
  return {
    ...makeInterview(overrides),
    problemTitle: null,
    hireSignal: null,
    overallScore: null,
    ...overrides,
  }
}

export function makeInterview(overrides: Partial<InterviewDto> = {}): InterviewDto {
  return {
    id: 'int-1',
    roundType: 'dsa',
    status: 'active',
    problemId: null,
    customPrompt: null,
    config: {
      difficulty: 'medium',
      topics: ['surprise_me'],
      language: 'python',
      executionMode: 'runnable_with_tests',
      problemSource: 'curated_bank',
      questionStructure: 'single_with_followups',
      interviewerStyle: 'faang_neutral',
      hintPolicy: 'on_request_only',
      durationMinutes: 45,
    },
    aiProviderId: 'claude-cli',
    aiModel: null,
    voice: {
      enabled: false,
      mode: 'ptt',
      vadSilenceMs: 1350,
      ttsEnabled: true,
      voiceId: 'af_heart',
      speed: 1,
    },
    currentPhase: 'clarify',
    twistInjected: false,
    elapsedActiveMs: 0,
    createdAt: 1_700_000_000_000,
    completedAt: null,
    ...overrides,
  }
}

export function makeTurn(turnIndex: number, overrides: Partial<TurnDto> = {}): TurnDto {
  return {
    id: `turn-${turnIndex}`,
    interviewId: 'int-1',
    turnIndex,
    role: turnIndex % 2 === 0 ? 'interviewer' : 'candidate',
    inputMode: 'text',
    contentText: `message ${turnIndex}`,
    snapshotId: null,
    interrupted: false,
    metrics: null,
    createdAt: 1_700_000_000_000 + turnIndex,
    ...overrides,
  }
}

export function makeWorkspace(overrides: Partial<WorkspaceState> = {}): WorkspaceState {
  return {
    ...emptyWorkspaceState(),
    files: { 'solution.py': { language: 'python', content: '# start\n' } },
    activeFilePath: 'solution.py',
    ...overrides,
  }
}

type SessionState = Extract<WsServerMessage, { type: 'session.state' }>

export function makeSessionState(overrides: Partial<SessionState> = {}): SessionState {
  const workspace = overrides.workspace ?? makeWorkspace()
  return {
    type: 'session.state',
    interview: makeInterview(),
    missedTurns: [],
    serverRevision: workspace.revision,
    workspace,
    ...overrides,
  }
}

// ── Report fixtures ──────────────────────────────────────────────────────────

export function makeScorecard(overrides: Partial<InterviewScorecard> = {}): InterviewScorecard {
  return {
    hireSignal: 'lean_hire',
    overallScore: 62,
    executiveSummary: 'You reached a working solution after one hint.',
    dimensions: [
      {
        id: 'problem_clarification',
        label: 'Problem clarification',
        score: 4,
        rationale: 'You asked about duplicates first.',
        evidence: [{ quote: 'Can the array contain duplicates?', turnIndex: 1 }],
      },
      {
        id: 'coding_fluency',
        label: 'Coding fluency',
        score: 2,
        rationale: 'The first version returned nothing.',
        evidence: [{ quote: 'seen[n] = i', filePath: 'solution.py', line: 3 }],
      },
      {
        id: 'communication',
        label: 'Communication',
        score: 3,
        rationale: 'Clear, if brief.',
        evidence: [{ quote: 'an unplaced quote' }],
      },
    ],
    strengths: ['Asked about duplicates before coding.'],
    improvements: [
      {
        title: 'State complexity earlier',
        detail: 'Say it before you code.',
        suggestedRewrite: 'seen = {}  # O(n) space',
      },
    ],
    timeline: [{ turnIndex: 3, label: 'Found the hash map idea', sentiment: 'positive' }],
    referenceSolutionMarkdown: 'Use a **hash map**: O(n) time.',
    ...overrides,
  }
}

export function makeDetail(overrides: Partial<InterviewDetailDto> = {}): InterviewDetailDto {
  return {
    interview: makeInterview({ status: 'completed', completedAt: 1_700_000_100_000 }),
    turns: [],
    evaluationState: { state: 'ready' },
    evaluation: makeScorecard(),
    problemTitle: 'Two Sum',
    ...overrides,
  }
}

/** A stored workspace with one file. */
export function makeSnapshot(
  id: string,
  revision: number,
  content: string,
  overrides: Partial<WorkspaceState> = {},
): ReplaySnapshotDto {
  return {
    id,
    revision,
    createdAt: 1_700_000_000_000 + revision,
    whiteboardImage: false,
    state: {
      ...emptyWorkspaceState(),
      revision,
      files: { 'solution.py': { language: 'python', content } },
      activeFilePath: 'solution.py',
      ...overrides,
    },
  }
}
