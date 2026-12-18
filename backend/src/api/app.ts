import express from 'express'
import { Router } from 'express'
import type { ApiDeps } from './context'
import { errorHandler, notFoundHandler } from './middleware/errorHandler'
import { requestLogger } from './middleware/requestLogger'
import { executionRoutes } from './routes/execution'
import { healthRoutes } from './routes/health'
import { interviewRoutes } from './routes/interviews'
import { roundRoutes } from './routes/rounds'
import { settingsRoutes } from './routes/settings'
import { hostGuard } from '../security/originPolicy'
import { mountFrontend } from './frontendStatic'

export const JSON_BODY_LIMIT = '256kb'

/** REST application: `/api/v1/*`, JSON in and out, errors in one envelope. */
export function createApp(deps: ApiDeps): express.Express {
  const app = express()
  app.disable('x-powered-by')

  app.use(requestLogger(deps.log))
  app.use(hostGuard(deps.policy))
  app.use(express.json({ limit: JSON_BODY_LIMIT }))

  const api = Router()
  api.use(healthRoutes(deps))
  api.use(roundRoutes(deps))
  api.use(interviewRoutes(deps))
  api.use(executionRoutes(deps))
  api.use(settingsRoutes(deps))
  app.use('/api/v1', api)
  if (deps.config.frontendDist) mountFrontend(app, deps.config.frontendDist)

  app.use(notFoundHandler)
  app.use(errorHandler(deps.log))
  return app
}
