import {PermissionModeSchema} from '#modules/permissions/main'
import {CanvasOrientationSchema, ThemeModeSchema} from '#modules/settings/main'
import {BuiltInThemeIdSchema} from '#modules/theme/main'
import {z} from 'zod'

const CountSchema = z.int().nonnegative()

/** The Settings a Report names, read at the same moment as its Tree. */
const ReportSettingsSchema = z.strictObject({
  canvasOrientation: CanvasOrientationSchema,
  /** A user's own Theme is `custom`: its name is theirs. */
  theme: z.union([BuiltInThemeIdSchema, z.literal('custom')]),
  themeMode: ThemeModeSchema,
})

export type ReportSettings = z.infer<typeof ReportSettingsSchema>

/**
 * A Tree's shape (ADR 0017): counts, choices and switches, never a title, a
 * name or a path.
 */
const ReportTreeSchema = z.strictObject({
  /** The most Turns on one Thread. */
  depth: CountSchema,
  turns: CountSchema,
  forks: CountSchema,
  /** Null when main recorded it without the window, which alone knows. */
  chatOpen: z.boolean().nullable(),
  linkedFolder: z.boolean(),
  /** The Tree's own, else the global one. */
  permissionMode: PermissionModeSchema,
  skillsOn: CountSchema,
  mcpServersOn: CountSchema,
  /** Plugins switched on as a whole. */
  pluginsOn: CountSchema,
})

export type ReportTree = z.infer<typeof ReportTreeSchema>

const NotRecordedSchema = z.literal('not-recorded')

export const RecordedSettingsSchema = z.union([
  ReportSettingsSchema,
  NotRecordedSchema,
])

export const RecordedTreeSchema = z.union([ReportTreeSchema, NotRecordedSchema])
