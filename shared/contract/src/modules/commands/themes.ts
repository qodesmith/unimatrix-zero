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

const ThemeExportCommand = z.strictObject({
  type: z.literal('theme.export'),
  id: ThemeIdSchema,
})

/** Only the user's own Themes have uuid ids; a built-in can't be deleted. */
const ThemeDeleteCommand = z.strictObject({
  type: z.literal('theme.delete'),
  id: z.uuid(),
})

export const THEME_COMMANDS = [
  ThemeImportCommand,
  ThemeExportCommand,
  ThemeDeleteCommand,
] as const

export const ThemeImportResult = z.strictObject({
  entry: ThemeEntrySchema,
  replaced: z.boolean(),
})

export const THEME_RESULTS = {
  'theme.import': ThemeImportResult,
  'theme.export': z.strictObject({saved: z.boolean()}),
  'theme.delete': z.strictObject({}),
} as const
