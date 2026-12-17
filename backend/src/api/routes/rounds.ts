import { Router } from 'express'
import { listRoundBlueprints } from '../../rounds/registry'
import type { ApiDeps } from '../context'

export function roundRoutes(_deps: ApiDeps): Router {
  const router = Router()
  router.get('/rounds/blueprints', (_req, res) => {
    res.json({ data: listRoundBlueprints() })
  })
  return router
}
