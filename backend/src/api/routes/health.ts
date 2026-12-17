import { Router } from 'express'
import { z } from 'zod'
import { SERVICE_API_VERSION, type HealthResponse } from '@ip/shared'
import type { ApiDeps } from '../context'
import { validate, validated } from '../middleware/validate'

const CapabilitiesQuery = z.object({ refresh: z.stringbool().default(false) })

export function healthRoutes(deps: ApiDeps): Router {
  const router = Router()

  // Bare body (no `data` envelope) so the dev page and external probes can read it directly.
  router.get('/health', (_req, res) => {
    const body: HealthResponse = {
      status: 'ok',
      service: 'backend',
      apiVersion: SERVICE_API_VERSION,
    }
    res.json(body)
  })

  router.get('/health/capabilities', validate('query', CapabilitiesQuery), async (_req, res) => {
    const { refresh } = validated<z.infer<typeof CapabilitiesQuery>>(res, 'query')
    res.json({ data: await deps.capabilities.get({ refresh }) })
  })

  return router
}
