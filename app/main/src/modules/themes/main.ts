import type {Database} from '#modules/database/main'
import type {Desktop} from '#modules/tree-files/main'
import type {Theme, ThemeEntry, ThemeId, ThemeList} from '@uz/contract/theme'

import {schema} from '#modules/database/main'
import {safeName, saving} from '#modules/exports/main'
import {BUILT_IN_THEMES, parseThemeFile} from '@uz/contract/theme'
import {asc, eq} from 'drizzle-orm'
import fs from 'node:fs/promises'

const {themes} = schema

type ThemeRow = typeof themes.$inferSelect

/** Null for a row that no longer reads as a Theme. */
function toEntry({id, json}: ThemeRow): ThemeEntry | null {
  const parsed = parseThemeFile(json)

  return parsed.ok ? {id, builtIn: false, theme: parsed.value} : null
}

function sameName(a: Theme, b: Theme) {
  return a.name.trim().toLowerCase() === b.name.trim().toLowerCase()
}

function refuseBuiltInName(theme: Theme) {
  const builtIn = BUILT_IN_THEMES.find(entry => sameName(entry.theme, theme))

  if (builtIn) {
    throw new Error(
      `${builtIn.theme.name} is the name of a built-in theme. Give yours another name in the file, then import it again.`
    )
  }
}

export type Themes = ReturnType<typeof createThemes>

export function createThemes(
  db: Database,
  desktop: Pick<Desktop, 'pickSaveFile'>
) {
  function list(): ThemeList {
    const own = db
      .select()
      .from(themes)
      .orderBy(asc(themes.createdAt), asc(themes.id))
      .all()
      .flatMap(row => toEntry(row) ?? [])

    return [...BUILT_IN_THEMES, ...own]
  }

  return {
    list,

    /** A Theme named like one of the user's replaces it and keeps its id. */
    import(theme: Theme, now: Date) {
      refuseBuiltInName(theme)

      const json = JSON.stringify(theme)

      const named = list().find(
        entry => !entry.builtIn && sameName(entry.theme, theme)
      )

      if (named) {
        db.update(themes).set({json}).where(eq(themes.id, named.id)).run()

        return {entry: {...named, theme}, replaced: true}
      }

      const {id} = db
        .insert(themes)
        .values({json, createdAt: now})
        .returning({id: themes.id})
        .get()

      return {entry: {id, builtIn: false, theme}, replaced: false}
    },

    /** False for a Theme the table doesn't have. */
    delete(id: string): boolean {
      return (
        db
          .delete(themes)
          .where(eq(themes.id, id))
          .returning({id: themes.id})
          .get() !== undefined
      )
    },

    /**
     * Writes the Theme as its author wrote it, never blended colors (ADR 0009).
     * Null for a Theme the list doesn't have.
     */
    async export(id: ThemeId): Promise<{saved: boolean} | null> {
      const theme = list().find(entry => entry.id === id)?.theme

      if (!theme) return null

      const target = await desktop.pickSaveFile(
        `${safeName(theme.name, 'Theme')}.json`
      )

      if (target === null) return {saved: false}

      await saving('theme', async () =>
        fs.writeFile(target, `${JSON.stringify(theme, null, 2)}\n`)
      )

      return {saved: true}
    },
  }
}
