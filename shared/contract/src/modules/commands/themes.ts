import {ThemeEntrySchema, ThemeIdSchema, ThemeSchema} from '#modules/theme/main'
import {z} from 'zod'

/**
 * The window reads the file and checks its Shiki names, which main can't; main
 * checks the rest again. A Theme named like one of the user's replaces it; a
 * built-in Theme's name is refused.
 */
const ThemeImportCommand = z.strictObject({
  type: z.literal('theme.import'),
  theme: ThemeSchema,
})

/** Writes the Theme as its author wrote it, never the blended colors. */
const ThemeExportCommand = z.strictObject({
  type: z.literal('theme.export'),
  id: ThemeIdSchema,
})

export const THEME_COMMANDS = [ThemeImportCommand, ThemeExportCommand] as const

export const THEME_RESULTS = {
  'theme.import': z.strictObject({
    entry: ThemeEntrySchema,
    replaced: z.boolean(),
  }),
  'theme.export': z.strictObject({saved: z.boolean()}),
} as const
