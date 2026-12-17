// One WebSocket per open interview (DESIGN §4.1, §10). `ManagedSocket` keeps it alive:
//  - reconnects with exponential backoff and jitter,
//  - ignores events from sockets it has already replaced (generation counter),
//  - reconnects at once when the tab becomes visible again or the network returns,
//  - gives up when the server refuses the interview (close code 1008).
import type { WsClientMessage, WsServerMessage } from '@ip/shared'

export type SocketStatus =
  /** Created, `connect()` not called yet. */
  | 'idle'
  /** First connection attempt in progress. */
  | 'connecting'
  | 'open'
  /** The connection dropped; waiting for the next attempt or attempting it. */
  | 'reconnecting'
  /** The server refused the interview. No further attempts. */
  | 'refused'
  /** `close()` was called. */
  | 'closed'

/** The part of `WebSocket` this class uses, so tests can supply a fake. */
export interface SocketLike {
  readonly readyState: number
  binaryType: string
  send(data: string | ArrayBufferView): void
  close(code?: number, reason?: string): void
  onopen: ((event: Event) => unknown) | null
  onmessage: ((event: MessageEvent) => unknown) | null
  onclose: ((event: CloseEvent) => unknown) | null
  onerror: ((event: Event) => unknown) | null
}

export interface TimerApi {
  set(fn: () => void, ms: number): unknown
  clear(handle: unknown): void
}

const realTimers: TimerApi = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

/** Browser events that should trigger an immediate reconnect. */
export interface RecoveryEvents {
  /** Calls `handler` when the tab becomes visible or the browser comes back online. Returns an unsubscribe. */
  subscribe(handler: () => void): () => void
}

function browserRecoveryEvents(): RecoveryEvents {
  return {
    subscribe(handler) {
      if (typeof window === 'undefined') return () => undefined
      const onVisible = () => {
        if (document.visibilityState === 'visible') handler()
      }
      window.addEventListener('online', handler)
      document.addEventListener('visibilitychange', onVisible)
      return () => {
        window.removeEventListener('online', handler)
        document.removeEventListener('visibilitychange', onVisible)
      }
    },
  }
}

const WS_OPEN = 1
const WS_CONNECTING = 0
/** The server closes with this when the interview does not exist (WsHub). */
export const CLOSE_POLICY_VIOLATION = 1008

export interface ManagedSocketOptions {
  /** Called for every attempt, so the URL can carry the latest `lastTurnIndex`. */
  url: () => string
  onMessage: (message: WsServerMessage) => void
  /** Binary frames (TTS audio in Phase 10). */
  onBinary?: (data: ArrayBuffer) => void
  onStatus?: (status: SocketStatus) => void
  createSocket?: (url: string) => SocketLike
  timers?: TimerApi
  /** In [0, 1). Replaceable so tests get exact delays. */
  random?: () => number
  recovery?: RecoveryEvents
  baseDelayMs?: number
  maxDelayMs?: number
}

export const DEFAULT_BASE_DELAY_MS = 500
export const DEFAULT_MAX_DELAY_MS = 10_000

/** Same-origin `/ws` URL; Vite proxies it to the backend in development. */
export function interviewSocketUrl(interviewId: string, lastTurnIndex: number): string {
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws'
  const params = new URLSearchParams({ interviewId, lastTurnIndex: String(lastTurnIndex) })
  return `${scheme}://${location.host}/ws?${params.toString()}`
}

export class ManagedSocket {
  private socket: SocketLike | undefined
  private generation = 0
  private attempt = 0
  private timer: unknown
  private current: SocketStatus = 'idle'
  private unsubscribeRecovery: (() => void) | undefined
  private readonly timers: TimerApi
  private readonly random: () => number

  constructor(private readonly options: ManagedSocketOptions) {
    this.timers = options.timers ?? realTimers
    this.random = options.random ?? Math.random
  }

  get status(): SocketStatus {
    return this.current
  }

  /** Starts connecting. Does nothing once started. */
  connect(): void {
    if (this.current !== 'idle') return
    this.unsubscribeRecovery = (this.options.recovery ?? browserRecoveryEvents()).subscribe(() =>
      this.recover(),
    )
    this.open('connecting')
  }

  /** Returns `false` when the socket is not open, so the caller can keep the message. */
  send(message: WsClientMessage): boolean {
    const socket = this.socket
    if (!socket || socket.readyState !== WS_OPEN) return false
    socket.send(JSON.stringify(message))
    return true
  }

  /** A binary frame (microphone audio, `0x01`). Dropped when the socket is not open: audio is live, not queued. */
  sendBinary(frame: Uint8Array): boolean {
    const socket = this.socket
    if (!socket || socket.readyState !== WS_OPEN) return false
    socket.send(frame)
    return true
  }

  /** Stops for good: no further attempts, no more callbacks. */
  close(): void {
    if (this.current === 'closed') return
    this.generation += 1
    this.cancelTimer()
    this.unsubscribeRecovery?.()
    this.unsubscribeRecovery = undefined
    this.detach(this.socket)
    this.socket?.close(1000, 'client closed')
    this.socket = undefined
    this.setStatus('closed')
  }

  /** The delay before attempt number `attempt` (0 for the first retry). Exposed for tests. */
  delayFor(attempt: number): number {
    const base = this.options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS
    const max = this.options.maxDelayMs ?? DEFAULT_MAX_DELAY_MS
    const ceiling = Math.min(max, base * 2 ** attempt)
    // "Equal jitter": half fixed, half random. Keeps a floor so retries never spin.
    return Math.round(ceiling / 2 + (ceiling / 2) * this.random())
  }

  private open(status: SocketStatus): void {
    this.setStatus(status)
    const generation = ++this.generation
    this.detach(this.socket)
    this.socket?.close()

    let socket: SocketLike
    try {
      socket = (this.options.createSocket ?? ((url) => new WebSocket(url)))(this.options.url())
    } catch {
      this.scheduleRetry(generation)
      return
    }
    socket.binaryType = 'arraybuffer'
    this.socket = socket

    // Every handler checks the generation: a socket that was replaced must not touch the state.
    socket.onopen = () => {
      if (generation !== this.generation) return
      this.setStatus('open')
    }
    socket.onmessage = (event) => {
      if (generation !== this.generation) return
      // The server has accepted us and sent something: the connection is healthy.
      this.attempt = 0
      this.dispatch(event.data)
    }
    socket.onclose = (event) => {
      if (generation !== this.generation) return
      this.socket = undefined
      if (event.code === CLOSE_POLICY_VIOLATION) {
        this.cancelTimer()
        this.unsubscribeRecovery?.()
        this.unsubscribeRecovery = undefined
        this.setStatus('refused')
        return
      }
      this.scheduleRetry(generation)
    }
    socket.onerror = () => {
      // A `close` event always follows; reconnecting is handled there.
    }
  }

  private dispatch(data: unknown): void {
    if (typeof data === 'string') {
      let parsed: unknown
      try {
        parsed = JSON.parse(data)
      } catch {
        return
      }
      if (
        typeof parsed === 'object' &&
        parsed !== null &&
        typeof (parsed as { type?: unknown }).type === 'string'
      ) {
        this.options.onMessage(parsed as WsServerMessage)
      }
      return
    }
    if (data instanceof ArrayBuffer) this.options.onBinary?.(data)
  }

  private scheduleRetry(generation: number): void {
    if (generation !== this.generation) return
    this.setStatus('reconnecting')
    this.cancelTimer()
    const delay = this.delayFor(this.attempt)
    this.attempt += 1
    this.timer = this.timers.set(() => {
      this.timer = undefined
      if (generation !== this.generation) return
      this.open('reconnecting')
    }, delay)
  }

  /** The tab came back or the network returned: do not wait out the backoff. */
  private recover(): void {
    if (this.current === 'closed' || this.current === 'refused' || this.current === 'idle') return
    const socket = this.socket
    if (socket && (socket.readyState === WS_OPEN || socket.readyState === WS_CONNECTING)) return
    this.cancelTimer()
    this.attempt = 0
    this.open('reconnecting')
  }

  private cancelTimer(): void {
    if (this.timer !== undefined) this.timers.clear(this.timer)
    this.timer = undefined
  }

  private detach(socket: SocketLike | undefined): void {
    if (!socket) return
    socket.onopen = null
    socket.onmessage = null
    socket.onclose = null
    socket.onerror = null
  }

  private setStatus(status: SocketStatus): void {
    if (this.current === status) return
    this.current = status
    this.options.onStatus?.(status)
  }
}
