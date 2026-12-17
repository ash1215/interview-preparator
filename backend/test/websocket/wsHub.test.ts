import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import WebSocket from 'ws'
import {
  VoiceSessionConfigSchema,
  encodeTtsFrame,
  parseRoundConfig,
  type WsServerMessage,
} from '@ip/shared'
import { startTestBackend, type TestBackend } from '../support/testBackend'

type SessionState = Extract<WsServerMessage, { type: 'session.state' }>
type ErrorMessage = Extract<WsServerMessage, { type: 'error' }>

let t: TestBackend
let interviewId: string
const sockets: WebSocket[] = []

async function setup(heartbeatMs = 60_000, options: { voice?: null } = {}): Promise<void> {
  t = await startTestBackend({ heartbeatMs, ...options })
  interviewId = t.repos.interviews.create({
    roundType: 'dsa',
    status: 'active',
    config: parseRoundConfig('dsa', {}),
    aiProviderId: 'claude-cli',
    providerSessionId: '00000000-0000-4000-8000-000000000001',
    voiceConfig: VoiceSessionConfigSchema.parse({}),
    currentPhase: 'clarify',
  }).id
}

beforeEach(async () => {
  await setup()
})
afterEach(async () => {
  for (const s of sockets.splice(0)) s.terminate()
  await t.close()
})

function wsUrl(id = interviewId, query = ''): string {
  return `ws://127.0.0.1:${t.port}/ws?interviewId=${id}${query}`
}

/** Buffers every incoming message so nothing is lost between `open` and the test's `await`. */
class Client {
  readonly socket: WebSocket
  private readonly queue: (WsServerMessage | Buffer)[] = []
  private waiters: ((m: WsServerMessage | Buffer) => void)[] = []

  constructor(url: string, headers: Record<string, string>, options: { autoPong?: boolean } = {}) {
    this.socket = new WebSocket(url, { headers, ...options })
    sockets.push(this.socket)
    this.socket.on('message', (data, isBinary) => {
      const msg = isBinary ? (data as Buffer) : (JSON.parse(data.toString()) as WsServerMessage)
      const waiter = this.waiters.shift()
      if (waiter) waiter(msg)
      else this.queue.push(msg)
    })
  }

  next<T extends WsServerMessage | Buffer = WsServerMessage>(): Promise<T> {
    const queued = this.queue.shift()
    if (queued) return Promise.resolve(queued as T)
    return new Promise((resolve) =>
      this.waiters.push(resolve as (m: WsServerMessage | Buffer) => void),
    )
  }

  send(data: string | Buffer): void {
    this.socket.send(data)
  }

  opened(): Promise<void> {
    if (this.socket.readyState === WebSocket.OPEN) return Promise.resolve()
    return new Promise((resolve, reject) => {
      this.socket.once('open', () => resolve())
      this.socket.once('error', reject)
    })
  }

  closed(): Promise<void> {
    if (this.socket.readyState === WebSocket.CLOSED) return Promise.resolve()
    return new Promise((resolve) => this.socket.once('close', () => resolve()))
  }
}

/** Resolves with the HTTP status the server refused the upgrade with. */
function refusedStatus(url: string, headers: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url, { headers })
    sockets.push(socket)
    socket.once('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0))
    socket.once('open', () => reject(new Error('upgrade should have been refused')))
    socket.once('error', () => undefined)
  })
}

/** Polls server-side state. Used only to observe the server, never to pace a test. */
async function waitFor(condition: () => boolean, timeoutMs = 2_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('condition not met in time')
    await new Promise((resolve) => setImmediate(resolve))
  }
}

describe('admission', () => {
  it('accepts the configured frontend origin and sends session.state', async () => {
    const client = new Client(wsUrl(), { Origin: t.frontendOrigin })
    await client.opened()
    const state = await client.next<SessionState>()
    expect(state).toMatchObject({
      type: 'session.state',
      interview: { id: interviewId, roundType: 'dsa' },
      missedTurns: [],
      serverRevision: 0,
    })
    expect(JSON.stringify(state)).not.toContain('providerSessionId')
  })

  it('refuses a foreign Origin with 403', async () => {
    expect(await refusedStatus(wsUrl(), { Origin: 'https://evil.example' })).toBe(403)
  })

  it('refuses a missing Origin with 403 (browsers always send one)', async () => {
    expect(await refusedStatus(wsUrl(), {})).toBe(403)
  })

  it('refuses a near-miss origin (same host, different port)', async () => {
    expect(
      await refusedStatus(wsUrl(), { Origin: `http://127.0.0.1:${t.config.frontendPort + 1}` }),
    ).toBe(403)
  })

  it('refuses a foreign Host header even with a valid Origin (DNS rebinding)', async () => {
    expect(
      await refusedStatus(wsUrl(), { Origin: t.frontendOrigin, Host: 'evil.example:5001' }),
    ).toBe(403)
  })

  it('returns 404 for an unknown interview and 400 for a malformed id', async () => {
    expect(
      await refusedStatus(wsUrl('11111111-2222-4333-8444-555555555555'), {
        Origin: t.frontendOrigin,
      }),
    ).toBe(404)
    expect(await refusedStatus(wsUrl('../../etc'), { Origin: t.frontendOrigin })).toBe(400)
  })

  it('returns 400 for a bad lastTurnIndex and 404 for other paths', async () => {
    expect(
      await refusedStatus(wsUrl(interviewId, '&lastTurnIndex=-5'), { Origin: t.frontendOrigin }),
    ).toBe(400)
    expect(
      await refusedStatus(wsUrl(interviewId, '&lastTurnIndex=abc'), { Origin: t.frontendOrigin }),
    ).toBe(400)
    const other = `ws://127.0.0.1:${t.port}/socket?interviewId=${interviewId}`
    expect(await refusedStatus(other, { Origin: t.frontendOrigin })).toBe(404)
  })
})

describe('reconnect catch-up and connection tracking', () => {
  it('sends only turns after lastTurnIndex and the latest snapshot revision', async () => {
    for (let i = 0; i < 4; i++) {
      t.repos.turns.append({
        interviewId,
        role: 'candidate',
        inputMode: 'text',
        contentText: `m${i}`,
      })
    }
    t.repos.snapshots.create({ interviewId, files: {} })
    t.repos.snapshots.create({ interviewId, files: {} })

    const client = new Client(wsUrl(interviewId, '&lastTurnIndex=1'), { Origin: t.frontendOrigin })
    const state = await client.next<SessionState>()
    expect(state.missedTurns.map((turn) => turn.turnIndex)).toEqual([2, 3])
    expect(state.serverRevision).toBe(2)
  })

  it('counts connections per interview and releases them on close', async () => {
    const client = new Client(wsUrl(), { Origin: t.frontendOrigin })
    await client.next()
    expect(t.backend.hub.connectionCount(interviewId)).toBe(1)
    client.socket.close()
    await client.closed()
    await waitFor(() => t.backend.hub.connectionCount(interviewId) === 0)
  })
})

describe('message handling', () => {
  // An interview already under way: the interviewer does not open on connect, so each test sees
  // only the frames it provokes.
  beforeEach(() => {
    t.repos.turns.append({
      interviewId,
      role: 'interviewer',
      inputMode: 'text',
      contentText: 'Welcome back.',
      interrupted: false,
    })
  })

  it('answers a malformed JSON frame with an error and keeps the connection open', async () => {
    const client = new Client(wsUrl(), { Origin: t.frontendOrigin })
    await client.next()
    client.send('{not json')
    const error = await client.next<ErrorMessage>()
    expect(error).toMatchObject({ type: 'error', code: 'VALIDATION_ERROR', recoverable: true })
    expect(client.socket.readyState).toBe(WebSocket.OPEN)
  })

  it('rejects a path traversal in a workspace patch', async () => {
    const client = new Client(wsUrl(), { Origin: t.frontendOrigin })
    await client.next()
    client.send(
      JSON.stringify({
        type: 'workspace.sync',
        clientRevision: 0,
        patch: { files: { '../../etc/passwd': { language: 'text', content: 'x' } } },
      }),
    )
    expect((await client.next<ErrorMessage>()).code).toBe('VALIDATION_ERROR')
  })

  it('answers a voice message with a recoverable error when voice is not set up', async () => {
    await t.close()
    await setup(60_000, { voice: null })
    const client = new Client(wsUrl(), { Origin: t.frontendOrigin })
    await client.next()
    client.send(JSON.stringify({ type: 'voice.ptt_start' }))
    // The interviewer's opening turn may arrive first; skip frames until the error.
    let message = await client.next<WsServerMessage>()
    while (message.type !== 'error') message = await client.next<WsServerMessage>()
    expect(message).toMatchObject({ code: 'STT_UNAVAILABLE', recoverable: true })
  })

  it('dispatches to a registered handler and turns a thrown error into INTERNAL_ERROR', async () => {
    t.backend.hub.on('session.pause_resume', (ctx, msg) => {
      if (msg.type !== 'session.pause_resume') return
      ctx.send({ type: 'phase.tick', phase: msg.action, elapsedMs: 0, remainingMs: 0 })
    })
    t.backend.hub.on('chat.send', () => {
      throw new Error('boom')
    })
    const client = new Client(wsUrl(), { Origin: t.frontendOrigin })
    await client.next()

    client.send(JSON.stringify({ type: 'session.pause_resume', action: 'pause' }))
    expect(await client.next()).toMatchObject({ type: 'phase.tick', phase: 'pause' })

    client.send(JSON.stringify({ type: 'chat.send', clientTurnId: 't', text: 'hi' }))
    const error = await client.next<ErrorMessage>()
    expect(error).toMatchObject({ code: 'INTERNAL_ERROR' })
    expect(JSON.stringify(error)).not.toContain('boom')
  })

  it('answers malformed binary frames and refuses server audio sent by a client', async () => {
    const client = new Client(wsUrl(), { Origin: t.frontendOrigin })
    await client.next()
    client.send(Buffer.from([0x09, 1, 2, 3]))
    expect((await client.next<ErrorMessage>()).code).toBe('VALIDATION_ERROR')

    // The server only receives microphone audio; a TTS frame sent by a client is refused.
    client.send(Buffer.from(encodeTtsFrame(1, 24_000, new Int16Array(4))))
    expect((await client.next<ErrorMessage>()).code).toBe('UNSUPPORTED_MESSAGE')
  })
})

describe('heartbeat', () => {
  it('terminates a peer that stops answering pings', async () => {
    await t.close()
    await setup(20)
    // `autoPong: false` makes the client ignore pings, like a laptop that went to sleep.
    const client = new Client(wsUrl(), { Origin: t.frontendOrigin }, { autoPong: false })
    await client.opened()
    await client.closed()
    await waitFor(() => t.backend.hub.connectionCount() === 0)
  })

  it('keeps a responsive peer connected across several heartbeats', async () => {
    await t.close()
    await setup(20)
    const client = new Client(wsUrl(), { Origin: t.frontendOrigin })
    await client.opened()
    let pings = 0
    client.socket.on('ping', () => pings++)
    await waitFor(() => pings >= 3)
    expect(client.socket.readyState).toBe(WebSocket.OPEN)
    expect(t.backend.hub.connectionCount(interviewId)).toBe(1)
  })
})
