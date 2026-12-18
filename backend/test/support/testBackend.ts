import { mkdtempSync, rmSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { MockAiProvider, type MockProviderOptions } from '../../src/ai/mockProvider'
import { AiProviderRegistry } from '../../src/ai/registry'
import { createBackend, type Backend } from '../../src/backend'
import { createCapabilityService, type CapabilityService } from '../../src/capabilities'
import { loadConfig, type Config } from '../../config/default'
import { openDatabase, type DatabaseHandle } from '../../src/db/client'
import { createRepositories, type Repositories } from '../../src/db/repositories'
import { createLogger } from '../../src/logger'
import { createInterviewFs, type InterviewFs } from '../../src/storage/interviewFs'
import type { CodeRunnerRegistry } from '../../src/execution/registry'
import type { Scheduler } from '../../src/util/scheduler'
import { fakeProviders } from '../../src/voice/fakes'
import type { VoiceServices } from '../../src/orchestrator/orchestrator'

/** Every test backend answers with these mocks. A test never reaches a real `claude`/`cursor-agent`. */
export const DEFAULT_MOCK_REPLY: MockProviderOptions['reply'] = () => ({ chunks: ['Hello.'] })

export interface TestBackend {
  /** The `claude-cli` and `cursor-cli` mocks, in that order of registration. */
  claude: MockAiProvider
  cursor: MockAiProvider
  config: Config
  backend: Backend
  database: DatabaseHandle
  repos: Repositories
  interviewFs: InterviewFs
  dataDir: string
  /** The fake voice providers in use (absent when voice is unset). */
  voice?: VoiceServices
  /** e.g. `http://127.0.0.1:52011` */
  url: string
  port: number
  /** The allowed frontend origin, for the WebSocket Origin header. */
  frontendOrigin: string
  close(): Promise<void>
}

/** Reserves `count` distinct free TCP ports. */
async function freePorts(count: number): Promise<number[]> {
  const servers = Array.from({ length: count }, () => net.createServer())
  await Promise.all(
    servers.map((s) => new Promise<void>((resolve) => s.listen(0, '127.0.0.1', resolve))),
  )
  const ports = servers.map((s) => (s.address() as AddressInfo).port)
  await Promise.all(servers.map((s) => new Promise<void>((resolve) => s.close(() => resolve()))))
  return ports
}

/** Capabilities that never touch the machine: no binaries, no network. */
export function offlineCapabilities(config: Config): CapabilityService {
  return createCapabilityService({
    config,
    resolve: async () => null,
    run: async () => ({ exitCode: 1, stdout: '', stderr: '', timedOut: false }),
    fetch: (async () => {
      throw new Error('offline')
    }) as typeof fetch,
  })
}

export interface TestBackendOptions {
  heartbeatMs?: number
  capabilities?: (config: Config) => CapabilityService
  /** Reply script for both mock providers. Defaults to a one-chunk greeting. */
  reply?: MockProviderOptions['reply']
  now?: () => number
  scheduler?: Scheduler
  /** What both mock providers answer to a structured (scorecard) request. */
  structuredReply?: MockProviderOptions['structuredReply']
  /** Code runners. Defaults to the real Piston runner, which tests must not reach: pass a fake. */
  runners?: CodeRunnerRegistry
  /** Voice providers. Defaults to fakes (no models); `null` leaves voice unset. */
  voice?: VoiceServices | null
  /** Built frontend to serve from the backend port (IP_FRONTEND_DIST). */
  frontendDist?: string
  /** Replaces the silent logger, to assert on what the server writes to its log. */
  log?: ReturnType<typeof createLogger>
}

export async function startTestBackend(options: TestBackendOptions = {}): Promise<TestBackend> {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'ip-api-'))
  const ports = await freePorts(5)
  const [backendPort, frontendPort, pistonPort, sttPort, ttsPort] = ports as [
    number,
    number,
    number,
    number,
    number,
  ]
  const config = loadConfig({
    env: {
      IP_DATA_DIR: dataDir,
      IP_BIND_HOST: '127.0.0.1',
      IP_BACKEND_PORT: String(backendPort),
      IP_FRONTEND_PORT: String(frontendPort),
      IP_PISTON_PORT: String(pistonPort),
      IP_STT_PORT: String(sttPort),
      IP_TTS_PORT: String(ttsPort),
      LOG_LEVEL: 'silent',
      ...(options.frontendDist ? { IP_FRONTEND_DIST: options.frontendDist } : {}),
    },
    envFile: false,
  })
  const database = openDatabase({ dataDir })
  const reply = options.reply ?? DEFAULT_MOCK_REPLY
  const claude = new MockAiProvider({
    id: 'claude-cli',
    reply,
    structuredReply: options.structuredReply,
  })
  const cursor = new MockAiProvider({
    id: 'cursor-cli',
    whiteboardDelivery: 'file',
    reply,
    structuredReply: options.structuredReply,
  })
  const voice: VoiceServices | null =
    options.voice === undefined ? { providers: fakeProviders() } : options.voice
  const backend = createBackend({
    config,
    database,
    log: options.log ?? createLogger('silent'),
    heartbeatMs: options.heartbeatMs,
    capabilities: options.capabilities?.(config) ?? offlineCapabilities(config),
    providers: new AiProviderRegistry().register(claude).register(cursor),
    now: options.now,
    scheduler: options.scheduler,
    runners: options.runners,
    voice,
  })
  await new Promise<void>((resolve) => backend.server.listen(backendPort, '127.0.0.1', resolve))

  return {
    claude,
    cursor,
    config,
    backend,
    ...(voice ? { voice } : {}),
    database,
    repos: createRepositories({ db: database.db }),
    interviewFs: createInterviewFs(dataDir),
    dataDir,
    port: backendPort,
    url: `http://127.0.0.1:${backendPort}`,
    frontendOrigin: config.frontendOrigin,
    async close() {
      await backend.close()
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    },
  }
}

export const DSA_INPUT = {
  roundType: 'dsa',
  config: { language: 'python', difficulty: 'easy' },
} as const
