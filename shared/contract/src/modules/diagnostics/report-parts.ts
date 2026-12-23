import {PermissionModeSchema} from '#modules/permissions/main'
import {CanvasOrientationSchema, ThemeModeSchema} from '#modules/settings/main'
import {BuiltInThemeIdSchema} from '#modules/theme/main'
import {z} from 'zod'

const CountSchema = z.int().nonnegative()

const ReportSettingsSchema = z.strictObject({
  canvasOrientation: CanvasOrientationSchema,
  /** A user's own Theme is `custom`: its name is theirs. */
  theme: z.union([BuiltInThemeIdSchema, z.literal('custom')]),
  themeMode: ThemeModeSchema,
})

export type ReportSettings = z.infer<typeof ReportSettingsSchema>

/** Counts, choices and switches, never a title, a name or a path (ADR 0017). */
const ReportTreeSchema = z.strictObject({
  depth: CountSchema,
  turns: CountSchema,
  forks: CountSchema,
  chatOpen: z.boolean().nullable(),
  linkedFolder: z.boolean(),
  permissionMode: PermissionModeSchema,
  skillsOn: CountSchema,
  mcpServersOn: CountSchema,
  pluginsOn: CountSchema,
})

export type ReportTree = z.infer<typeof ReportTreeSchema>

const NotRecordedSchema = z.literal('not-recorded')

export const RecordedSettingsSchema = z.union([
  ReportSettingsSchema,
  NotRecordedSchema,
])

export const RecordedTreeSchema = z.union([ReportTreeSchema, NotRecordedSchema])
