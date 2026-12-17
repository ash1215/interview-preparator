// Wires the HTTP app, the WebSocket hub, the orchestrator and the repositories together. Nothing
// here listens on a port: the caller decides when to listen, which keeps tests on ephemeral ports.
import http from 'node:http'
import { createCapabilityService, type CapabilityService } from './capabilities'
import { createApp } from './api/app'
import type { Config } from '../config/default'
import { createDefaultProviders } from './ai/defaultProviders'
import type { AiProviderRegistry } from './ai/registry'
import type { DatabaseHandle } from './db/client'
import { createDefaultRunners } from './execution/defaultRunners'
import { ExecutionService } from './execution/executionService'
import type { CodeRunnerRegistry } from './execution/registry'
import { createRepositories } from './db/repositories'
import type { Logger } from './logger'
import {
  createOrchestrator,
  type Orchestrator,
  type VoiceServices,
} from './orchestrator/orchestrator'
import { createDefaultVoiceServices } from './voice/defaultVoice'
import { createOriginPolicy } from './security/originPolicy'
import { createInterviewFs } from './storage/interviewFs'
import type { Scheduler } from './util/scheduler'
import { createWsHub, type WsHub } from './websocket/wsHub'
import type { WsClientMessage } from '@ip/shared'

export interface BackendDeps {
  config: Config
  database: DatabaseHandle
  log: Logger
  capabilities?: CapabilityService
  /** AI providers by id. Defaults to the real Claude and Cursor CLIs; tests pass mocks. */
  providers?: AiProviderRegistry
  /** Code runners. Defaults to the one `IP_CODE_RUNNER` names; tests pass a fake. */
  runners?: CodeRunnerRegistry
  /** Override the heartbeat interval (tests). */
  heartbeatMs?: number
  /** Clock and timer seams for the orchestrator (tests). */
  now?: () => number
  scheduler?: Scheduler
  /** Voice providers. Defaults to the real ones from config; `null` turns voice off (tests). */
  voice?: VoiceServices | null
}

export interface Backend {
  server: http.Server
  hub: WsHub
  orchestrator: Orchestrator
  /**
   * Ends every AI turn and provider process, closes sockets and the WebSocket server. Does not
   * close the database.
   */
  close(): Promise<void>
}

/** Client messages the orchestrator handles. The rest answer `UNSUPPORTED_MESSAGE` for now. */
const ORCHESTRATED: readonly WsClientMessage['type'][] = [
  'chat.send',
  'chat.stop',
  'chat.retry',
  'workspace.sync',
  'workspace.flush_ack',
  'session.pause_resume',
  'voice.configure',
  'voice.ptt_start',
  'voice.ptt_commit',
  'voice.barge_in',
  'voice.playback_status',
]

export function createBackend(deps: BackendDeps): Backend {
  const { config, database, log } = deps
  const policy = createOriginPolicy(config.allowedOrigins)
  const repos = createRepositories({ db: database.db })
  const interviewFs = createInterviewFs(config.dataDir)
  const capabilities = deps.capabilities ?? createCapabilityService({ config })
  const providers = deps.providers ?? createDefaultProviders(config)
  const voice =
    deps.voice === undefined ? createDefaultVoiceServices(config) : (deps.voice ?? undefined)

  const hub = createWsHub({ policy, repos, log, heartbeatMs: deps.heartbeatMs })
  const orchestrator = createOrchestrator({
    repos,
    interviewFs,
    providers,
    broadcast: (interviewId, message) => hub.broadcast(interviewId, message),
    broadcastBinary: (interviewId, bytes) => hub.broadcastBinary(interviewId, bytes),
    disconnect: (interviewId) => hub.closeInterview(interviewId),
    ...(voice ? { voice } : {}),
    log,
    now: deps.now,
    scheduler: deps.scheduler,
  })
  const execution = new ExecutionService({
    repos,
    workspaces: orchestrator.workspaces,
    runners: deps.runners ?? createDefaultRunners(config),
    log,
  })
  hub.setSessionSource({
    activeStream: (interviewId) => orchestrator.activeStream(interviewId),
    workspace: (interviewId) => orchestrator.workspaceForClient(interviewId),
  })
  for (const type of ORCHESTRATED) hub.on(type, (ctx, message) => orchestrator.handle(ctx, message))
  hub.onBinary((ctx, frame) => orchestrator.handleBinary(ctx, frame))
  hub.onConnected((ctx, connections) => orchestrator.connected(ctx, connections))
  hub.onDisconnected((interviewId, connections) =>
    orchestrator.disconnected(interviewId, connections),
  )

  const app = createApp({
    config,
    database,
    repos,
    interviewFs,
    capabilities,
    policy,
    orchestrator,
    execution,
    log,
  })
  const server = http.createServer(app)
  hub.attach(server)

  return {
    server,
    hub,
    orchestrator,
    async close() {
      // Turns and provider processes first, then the sockets that were watching them.
      await orchestrator.closeAll()
      await voice?.providers.tts?.dispose?.()
      await hub.close()
      await new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeIdleConnections()
      })
    },
  }
}
