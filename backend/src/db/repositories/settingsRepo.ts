import { eq } from 'drizzle-orm'
import { appSettings } from '../schema'
import { toContext, type RepoDeps } from './common'

export type SettingsObject = Record<string, unknown>

const SETTINGS_ROW_ID = 1

export function createSettingsRepo(deps: RepoDeps) {
  const { db, now } = toContext(deps)

  function read(): SettingsObject {
    return (
      db.select().from(appSettings).where(eq(appSettings.id, SETTINGS_ROW_ID)).get()?.settings ?? {}
    )
  }

  function write(settings: SettingsObject): SettingsObject {
    const values = { settings, updatedAt: now() }
    return db
      .insert(appSettings)
      .values({ id: SETTINGS_ROW_ID, ...values })
      .onConflictDoUpdate({ target: appSettings.id, set: values })
      .returning()
      .get().settings
  }

  return {
    /** `{}` before anything is saved. */
    get: read,

    /** Replaces the whole settings object. */
    set: write,

    /** Shallow merge; a key set to `undefined` is removed. Read-modify-write is atomic. */
    patch(patch: SettingsObject): SettingsObject {
      return db.transaction(() => {
        const next = { ...read(), ...patch }
        for (const [key, value] of Object.entries(next)) {
          if (value === undefined) delete next[key]
        }
        return write(next)
      })
    },
  }
}

export type SettingsRepo = ReturnType<typeof createSettingsRepo>
