import type {ArchiveReader} from './reader'
import type {Writer} from './restore-rows'

import {schema} from '#modules/database/main'
import {SettingsSchema} from '@uz/contract/settings'
import {z} from 'zod'

import {
  ARCHIVE_PATHS,
  ArchivedSystemPromptLibrarySchema,
  ArchivedThemesSchema,
} from './format'
import {UnreadableArchive} from './reader'

/** The built-in ones are every computer's already. */
function isUserMade(id: string) {
  return z.uuid().safeParse(id).success
}

/**
 * Settings, the System prompt library and Themes from an Archive of
 * everything. The app always writes its Settings into one, so one without
 * them is refused.
 */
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

  if (!settings) throw new UnreadableArchive()

  return {settings, library: library ?? [], themes: themes ?? []}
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
  for (const {id, name, text} of library.filter(entry =>
    isUserMade(entry.id)
  )) {
    tx.insert(schema.systemPromptLibrary)
      .values({id, name, text, createdAt: now})
      .onConflictDoNothing()
      .run()
  }

  for (const {id, theme} of themes.filter(entry => isUserMade(entry.id))) {
    tx.insert(schema.themes)
      .values({id, json: JSON.stringify(theme), createdAt: now})
      .onConflictDoNothing()
      .run()
  }
}
