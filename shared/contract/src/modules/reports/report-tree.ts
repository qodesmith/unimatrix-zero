import type {ReportSettings, ReportTree} from '#modules/diagnostics/main'

import {
  NotRecordedSchema,
  ReportSettingsSchema,
  ReportTreeSchema,
} from '#modules/diagnostics/main'
import {z} from 'zod'

/** `not-recorded` for a problem whose entry in Diagnostics holds none. */
export const ReportedSettingsSchema = z.union([
  ReportSettingsSchema,
  NotRecordedSchema,
])

export const ReportedTreeSchema = z.union([
  ReportTreeSchema,
  NotRecordedSchema,
  z.literal('none-open'),
])

export function settingsSection(settings: ReportSettings | 'not-recorded') {
  if (settings === 'not-recorded') {
    return '## The Settings\n\nThe Settings weren’t recorded with this problem.'
  }

  return [
    '## The Settings',
    '',
    `- Canvas: \`${settings.canvasOrientation}\``,
    `- Theme: \`${settings.theme}\`, mode \`${settings.themeMode}\``,
  ].join('\n')
}

function chatMode(chatOpen: boolean | null) {
  if (chatOpen === null) return 'unknown'

  return chatOpen ? 'open' : 'closed'
}

export function treeSection(tree: ReportTree | 'not-recorded' | 'none-open') {
  if (tree === 'none-open') return '## The Tree\n\nNo Tree was open.'

  if (tree === 'not-recorded') {
    return '## The Tree\n\nThe Tree wasn’t recorded with this problem.'
  }

  return [
    '## The Tree',
    '',
    `- Depth: \`${tree.depth}\` Turns`,
    `- Turns: \`${tree.turns}\``,
    `- Forks: \`${tree.forks}\``,
    `- Chat mode: \`${chatMode(tree.chatOpen)}\``,
    `- Linked folder: \`${tree.linkedFolder ? 'yes' : 'no'}\``,
    `- Permission mode: \`${tree.permissionMode}\``,
    `- On: \`${tree.skillsOn}\` Skills, \`${tree.mcpServersOn}\` MCP servers, \`${tree.pluginsOn}\` Plugins`,
  ].join('\n')
}
