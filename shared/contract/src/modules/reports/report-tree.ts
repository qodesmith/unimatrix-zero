import {PermissionModeSchema} from '#modules/permissions/main'
import {CanvasOrientationSchema, ThemeModeSchema} from '#modules/settings/main'
import {BuiltInThemeIdSchema} from '#modules/theme/main'
import {z} from 'zod'

const CountSchema = z.int().nonnegative()

/**
 * The Tree the user had open when they made the Report (ADR 0017): counts,
 * choices and switches, never a title, a name or a path. Canvas orientation,
 * the Theme and its mode are Settings, read with it.
 */
export const ReportTreeSchema = z.strictObject({
  /** The most Turns on one Thread. */
  depth: CountSchema,
  turns: CountSchema,
  forks: CountSchema,
  canvasOrientation: CanvasOrientationSchema,
  chatOpen: z.boolean(),
  linkedFolder: z.boolean(),
  /** The Tree's own, else the global one. */
  permissionMode: PermissionModeSchema,
  skillsOn: CountSchema,
  mcpServersOn: CountSchema,
  /** Plugins switched on as a whole. */
  pluginsOn: CountSchema,
  /** A user's own Theme is `custom`: its name is theirs. */
  theme: z.union([BuiltInThemeIdSchema, z.literal('custom')]),
  themeMode: ThemeModeSchema,
})

export type ReportTree = z.infer<typeof ReportTreeSchema>

export function treeSection(tree: ReportTree | null): string {
  if (tree === null) return '## The Tree\n\nNo Tree was open.'

  return [
    '## The Tree',
    '',
    `- Depth: \`${tree.depth}\` Turns`,
    `- Turns: \`${tree.turns}\``,
    `- Forks: \`${tree.forks}\``,
    `- Canvas: \`${tree.canvasOrientation}\`, chat mode \`${tree.chatOpen ? 'open' : 'closed'}\``,
    `- Linked folder: \`${tree.linkedFolder ? 'yes' : 'no'}\``,
    `- Permission mode: \`${tree.permissionMode}\``,
    `- On: \`${tree.skillsOn}\` Skills, \`${tree.mcpServersOn}\` MCP servers, \`${tree.pluginsOn}\` Plugins`,
    `- Theme: \`${tree.theme}\`, mode \`${tree.themeMode}\``,
  ].join('\n')
}
