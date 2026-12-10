import type {Database} from '#modules/database/main'
import type {Settings, SettingsUpdate} from '@uz/contract/settings'

import {schema} from '#modules/database/main'
import {DEFAULT_SETTINGS, SettingsSchema} from '@uz/contract/settings'
import {eq} from 'drizzle-orm'

type SettingKey = keyof Settings

function isSettingKey(key: string): key is SettingKey {
  return Object.hasOwn(SettingsSchema.shape, key)
}

const KEYS = Object.keys(SettingsSchema.shape).filter(isSettingKey)

function isPlainObject<T>(
  value: T
): value is Exclude<T & object, readonly unknown[]> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export type SettingsStore = ReturnType<typeof createSettings>

export function createSettings(
  db: Database,
  onSaved?: (saved: Settings) => void
) {
  const {settings} = schema

  function read(): Settings {
    const rows = db.select().from(settings).all()
    const result: Settings = {...DEFAULT_SETTINGS}

    for (const key of KEYS) {
      const stored = rows.find(candidate => candidate.key === key)?.value
      const fallback = DEFAULT_SETTINGS[key]

      // An object saved before a field joined it takes that field's default.
      const value =
        isPlainObject(fallback) && isPlainObject(stored)
          ? {...fallback, ...stored}
          : stored

      const parsed = SettingsSchema.shape[key].safeParse(value)

      if (parsed.success) {
        Object.assign(result, {[key]: parsed.data})
      }
    }

    return result
  }

  return {
    read,

    update(changes: SettingsUpdate): Settings {
      db.transaction(tx => {
        for (const key of KEYS) {
          const value = changes[key]

          if (value === undefined) continue

          if (value === null) {
            tx.delete(settings).where(eq(settings.key, key)).run()
            continue
          }

          tx.insert(settings)
            .values({key, value})
            .onConflictDoUpdate({target: settings.key, set: {value}})
            .run()
        }
      })

      const saved = read()
      onSaved?.(saved)

      return saved
    },
  }
}
