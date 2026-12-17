// Wires the HTTP app, the WebSocket hub and the repositories together. Nothing here listens on
// a port: the caller decides when to listen, which keeps tests on ephemeral ports.
import http from 'node:http'
import { createCapabilityService, type CapabilityService } from './capabilities'
import { createApp } from './api/app'
import type { Config } from '../config/default'
import type { DatabaseHandle } from './db/client'
import { createRepositories } from './db/repositories'
import type { Logger } from './logger'
import { createOriginPolicy } from './security/originPolicy'
import { createInterviewFs } from './storage/interviewFs'
import { createWsHub, type WsHub } from './websocket/wsHub'

export interface BackendDeps {
  config: Config
  database: DatabaseHandle
  log: Logger
  capabilities?: CapabilityService
  /** Override the heartbeat interval (tests). */
  heartbeatMs?: number
}

export interface Backend {
  server: http.Server
  hub: WsHub
  /** Closes sockets and the WebSocket server. Does not close the database. */
  close(): Promise<void>
}

export function createBackend(deps: BackendDeps): Backend {
  const { config, database, log } = deps
  const policy = createOriginPolicy(config.allowedOrigins)
  const repos = createRepositories({ db: database.db })
  const interviewFs = createInterviewFs(config.dataDir)
  const capabilities = deps.capabilities ?? createCapabilityService({ config })

  const app = createApp({ config, database, repos, interviewFs, capabilities, policy, log })
  const server = http.createServer(app)
  const hub = createWsHub({ policy, repos, log, heartbeatMs: deps.heartbeatMs })
  hub.attach(server)

  return {
    server,
    hub,
    async close() {
      await hub.close()
      await new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeIdleConnections()
      })
    },
  }
}
