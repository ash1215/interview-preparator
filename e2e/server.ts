// The backend for the Playwright suite (PLAN P12.1). Same wiring as backend/src/server.ts, except:
//   - the AI interviewers are scripted mocks (no `claude` or `cursor-agent`, no login, no network);
//   - candidate code runs in a fake runner (no Docker, no Piston);
//   - voice is off;
//   - the database lives in a fresh temp folder, and the ports come from e2e/playwright.config.ts.
// Ground rule 8: the suite never talks to a live CLI.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createBackend } from '../backend/src/backend'
import { createCapabilityService } from '../backend/src/capabilities'
import { MockAiProvider } from '../backend/src/ai/mockProvider'
import { AiProviderRegistry } from '../backend/src/ai/registry'
import { FakeCodeRunner, okOutput } from '../backend/src/execution/fakeRunner'
import { CodeRunnerRegistry } from '../backend/src/execution/registry'
import { loadConfig } from '../backend/config/default'
import { openDatabase } from '../backend/src/db/client'
import { createRepositories } from '../backend/src/db/repositories'
import { createLogger } from '../backend/src/logger'
import { seedHldProblemBank } from '../backend/src/rounds/hldProblemBank'
import { seedLldProblemBank } from '../backend/src/rounds/lldProblemBank'
import { seedProblemBank } from '../backend/src/rounds/problemBank'
import { e2eMockReply, E2E_SCORECARD } from './support/scripts'

const dataDir = mkdtempSync(path.join(tmpdir(), 'ip-e2e-'))
const config = loadConfig({ env: { ...process.env, IP_DATA_DIR: dataDir }, envFile: false })
const log = createLogger(config.logLevel)

const database = openDatabase({ dataDir })
const repos = createRepositories({ db: database.db })
seedProblemBank(repos, config.problemsDir, log)
seedLldProblemBank(repos, config.lldProblemsDir, log)
seedHldProblemBank(repos, config.hldProblemsDir, log)

// Both CLIs look installed and signed in, so the configurator offers them.
const capabilities = createCapabilityService({
  config,
  resolve: async (bin) => `/e2e/bin/${bin}`,
  run: async (_bin, args) => ({
    exitCode: 0,
    stdout: args.includes('--json')
      ? '{"loggedIn":true}'
      : args.includes('json')
        ? '{"isAuthenticated":true}'
        : '1.0.0',
    stderr: '',
    timedOut: false,
  }),
  fetch: (async () => {
    throw new Error('offline')
  }) as typeof fetch,
})

const claude = new MockAiProvider({
  id: 'claude-cli',
  reply: e2eMockReply,
  structuredReply: E2E_SCORECARD,
})
const cursor = new MockAiProvider({
  id: 'cursor-cli',
  whiteboardDelivery: 'file',
  reply: e2eMockReply,
  structuredReply: E2E_SCORECARD,
})

// Whatever the candidate runs, the fake reports the same output. It proves the Run path, not the
// judge (that is covered by the backend's execution tests).
const runner = new FakeCodeRunner(() => okOutput('42\n'), 'fake')

const backend = createBackend({
  config,
  database,
  log,
  capabilities,
  providers: new AiProviderRegistry().register(claude).register(cursor),
  runners: new CodeRunnerRegistry([runner], 'fake'),
  voice: null,
})

backend.server.listen(config.backendPort, config.bindHost, () => {
  log.info({ url: config.backendOrigin, dataDir }, 'e2e backend listening')
})

function shutdown(): void {
  backend
    .close()
    .then(() => {
      database.close()
      process.exitCode = 0
    })
    .catch(() => {
      process.exitCode = 1
    })
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
