import http from 'node:http'
import express from 'express'
import pino from 'pino'
import { SERVICE_API_VERSION, type HealthResponse } from '@ip/shared'
import { getConfig } from '../config/default'
import { openDatabase, type DatabaseHandle } from './db/client'

const config = getConfig()
const log = pino({ level: config.logLevel, name: 'backend' })

export function createApp(): express.Express {
  const app = express()
  app.disable('x-powered-by')
  app.get('/api/v1/health', (_req, res) => {
    const body: HealthResponse = {
      status: 'ok',
      service: 'backend',
      apiVersion: SERVICE_API_VERSION,
    }
    res.json(body)
  })
  return app
}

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
const server = http.createServer(createApp())

server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    // Name the variable so the user knows exactly what to change in .env.
    log.fatal(
      { port: config.backendPort },
      `Port ${config.backendPort} is already in use. Set IP_BACKEND_PORT in .env (or the shell) to a free port and restart.`,
    )
    process.exit(1)
  }
  log.fatal({ err }, 'backend server error')
  process.exit(1)
})

server.listen(config.backendPort, config.bindHost, () => {
  log.info({ url: config.backendOrigin }, 'backend listening')
})

let shuttingDown = false
function shutdown(signal: NodeJS.Signals): void {
  if (shuttingDown) return
  shuttingDown = true
  log.info({ signal }, 'shutting down')
  // Force exit if open connections keep the server from closing.
  const force = setTimeout(() => process.exit(1), 5000)
  force.unref()
  server.close(() => {
    database.close()
    process.exit(0)
  })
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
