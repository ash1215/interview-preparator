import WebSocket from 'ws'
import type { WsClientMessage, WsServerMessage } from '@ip/shared'
import type { TestBackend } from './testBackend'

const open = new Set<WebSocket>()

/** Ends every socket opened through `WsClient`. Call from `afterEach`. */
export function closeAllClients(): void {
  for (const socket of open) socket.terminate()
  open.clear()
}

type Of<T extends WsServerMessage['type']> = Extract<WsServerMessage, { type: T }>

/** A WebSocket test client. Messages are buffered, so none is lost between `open` and the test's `await`. */
export class WsClient {
  readonly socket: WebSocket
  private readonly queue: WsServerMessage[] = []
  private waiters: (() => void)[] = []
  /** Everything received, in order, for assertions on the whole conversation. */
  readonly received: WsServerMessage[] = []
  /** Binary frames (TTS audio), in arrival order. */
  readonly binaries: Uint8Array[] = []

  constructor(t: TestBackend, interviewId: string, query = '') {
    this.socket = new WebSocket(`ws://127.0.0.1:${t.port}/ws?interviewId=${interviewId}${query}`, {
      headers: { Origin: t.frontendOrigin },
    })
    open.add(this.socket)
    this.socket.on('message', (data, isBinary) => {
      if (isBinary) {
        this.binaries.push(new Uint8Array(data as Buffer))
        return
      }
      const message = JSON.parse(data.toString()) as WsServerMessage
      this.received.push(message)
      this.queue.push(message)
      this.waiters.shift()?.()
    })
  }

  send(message: WsClientMessage): void {
    this.socket.send(JSON.stringify(message))
  }

  /** The next message not yet consumed. */
  async next(): Promise<WsServerMessage> {
    while (this.queue.length === 0) {
      await new Promise<void>((resolve) => this.waiters.push(resolve))
    }
    return this.queue.shift() as WsServerMessage
  }

  /** Consumes messages up to and including the first of `type`. `all` includes that last one. */
  async until<T extends WsServerMessage['type']>(
    type: T,
  ): Promise<{ all: WsServerMessage[]; last: Of<T> }> {
    const all: WsServerMessage[] = []
    for (;;) {
      const message = await this.next()
      all.push(message)
      if (message.type === type) return { all, last: message as Of<T> }
    }
  }

  /** Consumes messages up to the first of `type` and returns just that one. */
  async expect<T extends WsServerMessage['type']>(type: T): Promise<Of<T>> {
    return (await this.until(type)).last
  }

  /** The `ai.text_delta` text in `messages`, joined. */
  static deltas(messages: readonly WsServerMessage[]): string {
    return messages.map((m) => (m.type === 'ai.text_delta' ? m.delta : '')).join('')
  }

  /** Resolves once the server has closed the socket (after `terminate`, this is immediate). */
  closed(): Promise<void> {
    if (this.socket.readyState === WebSocket.CLOSED) return Promise.resolve()
    return new Promise((resolve) => this.socket.once('close', () => resolve()))
  }

  opened(): Promise<void> {
    if (this.socket.readyState === WebSocket.OPEN) return Promise.resolve()
    return new Promise((resolve, reject) => {
      this.socket.once('open', () => resolve())
      this.socket.once('error', reject)
    })
  }

  /** Drops the connection without a close handshake, like a killed tab or a lost network. */
  kill(): Promise<void> {
    this.socket.terminate()
    return this.closed()
  }
}

/** A promise a test settles by hand. */
export function deferred<T = void>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

/**
 * A `gate` for `MockTurnScript` that lets `passes` chunks through and holds the next one until
 * `release()`. Lets a test stop a reply at an exact point.
 */
export function holdAfter(passes: number): { gate: () => Promise<void>; release: () => void } {
  const latch = deferred()
  let calls = 0
  return {
    gate: async () => {
      calls += 1
      if (calls > passes) await latch.promise
    },
    release: () => latch.resolve(),
  }
}

/** Polls server-side state. Used only to observe the server, never to pace a test. */
export async function waitFor(condition: () => boolean, timeoutMs = 2_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('condition not met in time')
    await new Promise((resolve) => setImmediate(resolve))
  }
}
