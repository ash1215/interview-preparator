import { Router } from 'express'
import { SettingsPatchSchema, SettingsSchema, type Settings, type SettingsPatch } from '@ip/shared'
import { isKnownProviderId } from '../../ai/providerIds'
import { badRequest } from '../errors'
import type { ApiDeps } from '../context'
import { validate } from '../middleware/validate'

export function settingsRoutes(deps: ApiDeps): Router {
  const { repos } = deps
  const router = Router()

  // Settings only hold the fields in SettingsSchema, so GET cannot return anything else.
  router.get('/settings', (_req, res) => {
    res.json({ data: SettingsSchema.parse(repos.settings.get()) satisfies Settings })
  })

  router.patch('/settings', validate('body', SettingsPatchSchema), (req, res) => {
    const patch = req.body as SettingsPatch
    const update: Record<string, unknown> = {}

    if (patch.defaultAiProviderId !== undefined) {
      if (!isKnownProviderId(patch.defaultAiProviderId)) {
        throw badRequest('Unknown AI provider', [
          {
            path: 'defaultAiProviderId',
            message: `"${patch.defaultAiProviderId}" is not a known provider`,
          },
        ])
      }
      update.defaultAiProviderId = patch.defaultAiProviderId
    }
    if (patch.defaultAiModel !== undefined) {
      // `null` removes the key; `undefined` in patch() deletes it.
      update.defaultAiModel = patch.defaultAiModel ?? undefined
    }
    if (patch.defaultVoice !== undefined) update.defaultVoice = patch.defaultVoice

    const stored = repos.settings.patch(update)
    res.json({ data: SettingsSchema.parse(stored) satisfies Settings })
  })

  return router
}
