import type {Database} from '#modules/database/main'
import type {ArchiveReader} from './reader'

import {schema} from '#modules/database/main'
import {SettingsSchema} from '@uz/contract/settings'
import {z} from 'zod'

import {
  ARCHIVE_PATHS,
  ArchivedSystemPromptLibrarySchema,
  ArchivedThemesSchema,
} from './format'

type Writer = Parameters<Parameters<Database['transaction']>[0]>[0]

/** The built-in ones are every computer's already. */
function isUsers(id: string) {
  return z.uuid().safeParse(id).success
}

/** Settings, the System prompt library and Themes from an Archive of everything. */
export async function readAppData(reader: ArchiveReader) {
  if (reader.manifest.kind !== 'everything') return null

  const [settings, library, themes] = await Promise.all([
    reader.json(ARCHIVE_PATHS.settings, SettingsSchema),
    reader.json(
      ARCHIVE_PATHS.systemPromptLibrary,
      ArchivedSystemPromptLibrarySchema
    ),
    reader.json(ARCHIVE_PATHS.themes, ArchivedThemesSchema),
  ])

  return settings && {settings, library: library ?? [], themes: themes ?? []}
}

export type AppData = NonNullable<Awaited<ReturnType<typeof readAppData>>>

/**
 * Adds each archived System prompt and Theme this computer doesn't have, so
 * the archived Settings never name one that's missing. Yours stay as they are.
 */
export function insertLibraryAndThemes(
  tx: Writer,
  {library, themes}: AppData,
  now: Date
) {
  for (const {id, name, text} of library.filter(entry => isUsers(entry.id))) {
    tx.insert(schema.systemPromptLibrary)
      .values({id, name, text, createdAt: now})
      .onConflictDoNothing()
      .run()
  }

  for (const {id, theme} of themes.filter(entry => isUsers(entry.id))) {
    tx.insert(schema.themes)
      .values({id, json: JSON.stringify(theme), createdAt: now})
      .onConflictDoNothing()
      .run()
  }
}
