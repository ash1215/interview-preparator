// Process entry point: load config, open the database, start the HTTP + WebSocket server.
import { getConfig } from '../config/default'
import { createBackend } from './backend'
import { openDatabase, type DatabaseHandle } from './db/client'
import { createLogger } from './logger'
import { createRepositories } from './db/repositories'
import { seedHldProblemBank } from './rounds/hldProblemBank'
import { seedLldProblemBank } from './rounds/lldProblemBank'
import { seedProblemBank } from './rounds/problemBank'
import { isPortListening } from './util/portProbe'

const config = getConfig()
const log = createLogger(config.logLevel)

function openAppDatabase(): DatabaseHandle {
  try {
    const database = openDatabase({ dataDir: config.dataDir })
    log.info({ dataDir: config.dataDir, file: database.location }, 'database ready')
    return database
  } catch (err) {
    log.fatal(
      { err, dataDir: config.dataDir },
      'Cannot open the database. Check that the directory is writable, or set IP_DATA_DIR in .env.',
    )
    process.exit(1)
  }
}

const database = openAppDatabase()
seedProblemBank(createRepositories({ db: database.db }), config.problemsDir, log)
seedLldProblemBank(createRepositories({ db: database.db }), config.lldProblemsDir, log)
seedHldProblemBank(createRepositories({ db: database.db }), config.hldProblemsDir, log)
const backend = createBackend({ config, database, log })

/** Names the variable so the user knows exactly what to change in .env, then exits. */
function exitPortInUse(): never {
  log.fatal(
    { port: config.backendPort },
    `Port ${config.backendPort} is already in use. Set IP_BACKEND_PORT in .env (or the shell) to a free port and restart.`,
  )
  process.exit(1)
}

backend.server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') exitPortInUse()
  log.fatal({ err }, 'backend server error')
  process.exit(1)
})

// `listen` reports EADDRINUSE only when the new bind collides exactly. Another process on the
// wildcard address (claude-workbench listens on `*:3001`) would not collide on macOS, and we would
// shadow it. Ask the port first.
const probeHost =
  config.bindHost === '0.0.0.0' || config.bindHost === '::' ? '127.0.0.1' : config.bindHost
if (await isPortListening(config.backendPort, probeHost)) exitPortInUse()

backend.server.listen(config.backendPort, config.bindHost, () => {
  log.info({ url: config.backendOrigin }, 'backend listening')
})

let shuttingDown = false
function shutdown(signal: NodeJS.Signals): void {
  if (shuttingDown) return
  shuttingDown = true
  log.info({ signal }, 'shutting down')
  // Force exit if something keeps the process alive.
  const force = setTimeout(() => process.exit(1), 5000)
  force.unref()
  backend
    .close()
    .then(() => {
      database.close()
      // Not process.exit(0): with the VAD model loaded, onnxruntime-node aborts the process in native
      // teardown on an explicit exit. Setting the code and letting the event loop drain exits cleanly.
      // The force timer above (unref'd) still ends a process something keeps alive.
      process.exitCode = 0
    })
    .catch((err: unknown) => {
      log.error({ err }, 'shutdown failed')
      process.exit(1)
    })
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
