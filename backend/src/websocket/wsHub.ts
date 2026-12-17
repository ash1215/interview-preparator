// Multiplexed WebSocket hub at `/ws?interviewId=<uuid>&lastTurnIndex=<n>` (DESIGN §4.1, §11).
// Admission: Host and Origin must be allowed, the interview must exist, and the query must be
// valid. Afterwards: text frames are JSON control messages, binary frames are audio, and a
// 30 s ping/pong heartbeat drops dead peers.
import type { IncomingMessage, Server as HttpServer } from 'node:http'
import type { Duplex } from 'node:stream'
import { WebSocket, WebSocketServer, type RawData } from 'ws'
import {
  WS_HEARTBEAT_MS,
  decodeBinaryFrame,
  parseClientMessage,
  type ErrorCode,
  type WsClientMessage,
  type WsServerMessage,
} from '@ip/shared'
import { toInterviewDto, toTurnDto } from '../db/mappers'
import type { Repositories } from '../db/repositories'
import type { Logger } from '../logger'
import { isAllowedHost, isAllowedOrigin, type OriginPolicy } from '../security/originPolicy'
import { INTERVIEW_ID_PATTERN } from '../storage/interviewFs'

export const WS_PATH = '/ws'
/** Large enough for a base64 whiteboard PNG plus a workspace patch. */
export const WS_MAX_PAYLOAD_BYTES = 10 * 1024 * 1024

export interface ClientContext {
  readonly interviewId: string
  send(message: WsServerMessage): void
  sendError(code: ErrorCode, message: string, recoverable?: boolean): void
}

export type ClientHandler = (ctx: ClientContext, message: WsClientMessage) => void | Promise<void>

export interface WsHubOptions {
  policy: OriginPolicy
  repos: Pick<Repositories, 'interviews' | 'turns' | 'snapshots'>
  log: Logger
  heartbeatMs?: number
}

export interface WsHub {
  /** Starts handling `upgrade` on `server` and the heartbeat timer. */
  attach(server: HttpServer): void
  /** Registers the handler for one control message type. Unregistered types get an error frame. */
  on(type: WsClientMessage['type'], handler: ClientHandler): void
  connectionCount(interviewId?: string): number
  close(): Promise<void>
}

interface ClientState {
  socket: WebSocket
  interviewId: string
  isAlive: boolean
}

function rejectUpgrade(socket: Duplex, status: number, reason: string): void {
  socket.write(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
  socket.destroy()
}

function toBytes(data: RawData): Uint8Array {
  if (Array.isArray(data)) return new Uint8Array(Buffer.concat(data))
  if (data instanceof ArrayBuffer) return new Uint8Array(data)
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
}

export function createWsHub(options: WsHubOptions): WsHub {
  const { policy, repos, log } = options
  const heartbeatMs = options.heartbeatMs ?? WS_HEARTBEAT_MS
  const wss = new WebSocketServer({ noServer: true, maxPayload: WS_MAX_PAYLOAD_BYTES })
  const clients = new Map<WebSocket, ClientState>()
  const handlers = new Map<string, ClientHandler>()
  let heartbeat: NodeJS.Timeout | undefined

  function sendTo(socket: WebSocket, message: WsServerMessage): void {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message))
  }

  function contextFor(state: ClientState): ClientContext {
    return {
      interviewId: state.interviewId,
      send: (message) => sendTo(state.socket, message),
      sendError: (code, message, recoverable = true) =>
        sendTo(state.socket, { type: 'error', code, message, recoverable }),
    }
  }

  function sendSessionState(state: ClientState, lastTurnIndex: number): void {
    const interview = repos.interviews.getById(state.interviewId)
    const ctx = contextFor(state)
    if (!interview) {
      ctx.sendError('NOT_FOUND', 'Interview no longer exists', false)
      state.socket.close(1008, 'interview not found')
      return
    }
    ctx.send({
      type: 'session.state',
      interview: toInterviewDto(interview),
      missedTurns: repos.turns
        .listByInterview(state.interviewId, { afterIndex: lastTurnIndex })
        .map(toTurnDto),
      serverRevision: repos.snapshots.getLatest(state.interviewId)?.revision ?? 0,
    })
  }

  async function onMessage(state: ClientState, data: RawData, isBinary: boolean): Promise<void> {
    const ctx = contextFor(state)
    if (isBinary) {
      // Audio is accepted once the voice pipeline exists (Phase 10).
      const frame = decodeBinaryFrame(toBytes(data))
      if (!frame) ctx.sendError('VALIDATION_ERROR', 'malformed binary frame')
      else ctx.sendError('UNSUPPORTED_MESSAGE', 'audio frames are not accepted yet')
      return
    }

    const parsed = parseClientMessage(Buffer.from(toBytes(data)).toString('utf8'))
    if (!parsed.ok) {
      ctx.sendError('VALIDATION_ERROR', parsed.error)
      return
    }
    const handler = handlers.get(parsed.message.type)
    if (!handler) {
      ctx.sendError('UNSUPPORTED_MESSAGE', `"${parsed.message.type}" is not available yet`)
      return
    }
    try {
      await handler(ctx, parsed.message)
    } catch (err) {
      log.error(
        { err, type: parsed.message.type, interviewId: state.interviewId },
        'ws handler failed',
      )
      ctx.sendError('INTERNAL_ERROR', 'Something went wrong handling that message')
    }
  }

  function onConnection(socket: WebSocket, interviewId: string, lastTurnIndex: number): void {
    const state: ClientState = { socket, interviewId, isAlive: true }
    clients.set(socket, state)
    log.info({ interviewId, connections: clients.size }, 'ws connected')

    socket.on('pong', () => {
      state.isAlive = true
    })
    socket.on('message', (data, isBinary) => {
      void onMessage(state, data, isBinary)
    })
    socket.on('error', (err) => {
      log.warn({ err, interviewId }, 'ws socket error')
    })
    socket.on('close', () => {
      clients.delete(socket)
      log.info({ interviewId, connections: clients.size }, 'ws closed')
    })

    sendSessionState(state, lastTurnIndex)
  }

  function handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    const url = new URL(req.url ?? '/', 'http://localhost')
    if (url.pathname !== WS_PATH) {
      rejectUpgrade(socket, 404, 'Not Found')
      return
    }
    if (!isAllowedHost(policy, req.headers.host)) {
      log.warn({ host: req.headers.host ?? null }, 'ws host rejected')
      rejectUpgrade(socket, 403, 'Forbidden')
      return
    }
    const origin = req.headers.origin
    if (!isAllowedOrigin(policy, origin)) {
      // Logged without the value: it is attacker-controlled text.
      log.warn({ hasOrigin: origin !== undefined }, 'ws origin rejected')
      rejectUpgrade(socket, 403, 'Forbidden')
      return
    }

    const interviewId = url.searchParams.get('interviewId') ?? ''
    if (!INTERVIEW_ID_PATTERN.test(interviewId)) {
      rejectUpgrade(socket, 400, 'Bad Request')
      return
    }
    const rawIndex = url.searchParams.get('lastTurnIndex') ?? '-1'
    const lastTurnIndex = /^-?\d+$/.test(rawIndex) ? Number(rawIndex) : Number.NaN
    if (!Number.isInteger(lastTurnIndex) || lastTurnIndex < -1) {
      rejectUpgrade(socket, 400, 'Bad Request')
      return
    }
    if (!repos.interviews.getById(interviewId)) {
      rejectUpgrade(socket, 404, 'Not Found')
      return
    }

    wss.handleUpgrade(req, socket, head, (ws) => onConnection(ws, interviewId, lastTurnIndex))
  }

  function runHeartbeat(): void {
    for (const [socket, state] of clients) {
      if (!state.isAlive) {
        // No pong since the last ping: the peer is gone (sleep, network drop, killed tab).
        log.info({ interviewId: state.interviewId }, 'ws heartbeat timeout')
        socket.terminate()
        continue
      }
      state.isAlive = false
      socket.ping()
    }
  }

  return {
    attach(server) {
      server.on('upgrade', handleUpgrade)
      heartbeat = setInterval(runHeartbeat, heartbeatMs)
      heartbeat.unref()
    },
    on(type, handler) {
      handlers.set(type, handler)
    },
    connectionCount(interviewId) {
      if (interviewId === undefined) return clients.size
      let n = 0
      for (const state of clients.values()) if (state.interviewId === interviewId) n++
      return n
    },
    async close() {
      if (heartbeat) clearInterval(heartbeat)
      for (const socket of clients.keys()) socket.terminate()
      await new Promise<void>((resolve) => wss.close(() => resolve()))
    },
  }
}
