import {z} from 'zod'

export const ReportGroupSchema = z.enum([
  'chat',
  'trees',
  'connections',
  'tools',
  'settings',
  'archives-and-exports',
  'idle-or-background',
])

export type ReportGroup = z.infer<typeof ReportGroupSchema>

/** Keyed by the part of a command's type before its first dot. */
const GROUP_OF_PREFIX = new Map<string, ReportGroup>(
  Object.entries({
    attachment: 'chat',
    image: 'chat',
    prompt: 'chat',
    reply: 'chat',
    snapshots: 'chat',
    summary: 'chat',
    tree: 'chat',
    'tree-file': 'chat',
    'tree-files': 'chat',
    collection: 'trees',
    search: 'trees',
    trees: 'trees',
    provider: 'connections',
    'sign-in': 'connections',
    usage: 'connections',
    'mcp-server': 'tools',
    plugin: 'tools',
    'skill-folder': 'tools',
    skills: 'tools',
    'system-prompt': 'tools',
    diagnostics: 'settings',
    layout: 'settings',
    settings: 'settings',
    storage: 'settings',
    theme: 'settings',
    archive: 'archives-and-exports',
    export: 'archives-and-exports',
  } satisfies Record<string, ReportGroup>)
)

export function groupOf(lastCommand: string | null): ReportGroup {
  const [prefix = ''] = lastCommand?.split('.') ?? []

  return GROUP_OF_PREFIX.get(prefix) ?? 'idle-or-background'
}

export function tellsWhatUserWasDoing(type: string): boolean {
  return (
    type !== 'app.ping' &&
    type !== 'diagnostics.record' &&
    !type.startsWith('reports.')
  )
}
