import type {Bridge} from '@uz/contract/bridge'
import type {Command, CommandOutcome, CommandType} from '@uz/contract/commands'
import type {AppEvent} from '@uz/contract/events'
import type {McpMissingProgram} from '@uz/contract/mcp-servers'
import type {McpServerStatus, ProviderStatus} from '@uz/contract/providers'
import type {
  OwnSkill,
  PluginEntry,
  PluginFound,
  PluginMcpServer,
  Skill,
  SkillClash,
  SkillFolderEntry,
  SkillLibrary,
  VendorSkillFolder,
} from '@uz/contract/skills'

import {CAPABILITIES} from '#modules/test-providers/main'
import {DEFAULT_LAYOUT} from '@uz/contract/layout'
import {DEFAULT_SETTINGS} from '@uz/contract/settings'
import {PRESETS} from '@uz/contract/system-prompts'
import {BUILT_IN_THEMES} from '@uz/contract/theme'

export function skill(name: string, fields: Partial<Skill> = {}): Skill {
  return {
    name,
    description: `What ${name} does.`,
    folder: `/Users/sam/skills/${name}`,
    namespace: null,
    leftOut: [],
    ...fields,
  }
}

export function folderEntry(
  fields: Partial<SkillFolderEntry> = {}
): SkillFolderEntry {
  return {
    id: crypto.randomUUID(),
    folder: '/Users/sam/skills',
    onInNewTrees: true,
    skills: [skill('pdf'), skill('slides')],
    missing: false,
    ...fields,
  }
}

export function localServer(
  fields: Partial<PluginMcpServer> = {}
): PluginMcpServer {
  return {
    id: 'writer-files',
    name: 'Files',
    transport: {
      type: 'stdio',
      command: 'npx',
      args: ['-y', 'files-server'],
      env: {},
    },
    toReview: false,
    onInTrees: 0,
    ...fields,
  }
}

export function webServer(
  fields: Partial<PluginMcpServer> = {}
): PluginMcpServer {
  return {
    id: 'writer-calendar',
    name: 'Calendar',
    transport: {type: 'http', url: 'https://example.com/mcp', headers: {}},
    toReview: false,
    onInTrees: 0,
    ...fields,
  }
}

export function pluginEntry(fields: Partial<PluginEntry> = {}): PluginEntry {
  return {
    id: crypto.randomUUID(),
    folder: '/Users/sam/plugins/writer',
    name: 'Writer',
    onInNewTrees: true,
    skills: [skill('draft'), skill('edit')],
    mcpServers: [localServer()],
    unsupported: [],
    missing: false,
    ...fields,
  }
}

export function pluginFound(fields: Partial<PluginFound> = {}): PluginFound {
  return {
    folder: '/Users/sam/plugins/writer',
    name: 'Writer',
    skills: [skill('draft')],
    mcpServers: [],
    unsupported: [],
    dropped: [],
    ...fields,
  }
}

interface Saved {
  folders?: SkillFolderEntry[]
  plugins?: PluginEntry[]
  /** What the folder picker gives back: null when the user closes it. */
  picked?: SkillFolderEntry | null
  vendorFolders?: Partial<Record<VendorSkillFolder, SkillFolderEntry>>
  /** What `plugin.read` finds: null when the user closes the picker. */
  found?: PluginFound | null
  /** What a rescan finds, in place of the library as it is. */
  rescanned?: SkillLibrary
  status?: McpServerStatus[]
  missingPrograms?: McpMissingProgram[]
  providers?: ProviderStatus[]
  refuses?: CommandType[]
  /** What each switch of a Tree's Skill or Plugin says it switched off. */
  clashes?: SkillClash[]
  /** What each scan of the Tree's files finds, in turn; the last one after. */
  ownSkills?: OwnSkill[][]
}

const BOTH_KNOWN: ProviderStatus[] = [
  {
    provider: 'claude',
    status: 'ready',
    account: null,
    capabilities: CAPABILITIES.claude,
    sandbox: null,
    signedOutBy: null,
    program: null,
  },
  {
    provider: 'chatgpt',
    status: 'ready',
    account: null,
    capabilities: CAPABILITIES.chatgpt,
    sandbox: null,
    signedOutBy: null,
    program: null,
  },
]

type LibraryCommand = Extract<
  Command,
  {type: `skill-folder.${string}` | 'skills.rescan' | `plugin.${string}`}
>

function isLibraryCommand(command: Command): command is LibraryCommand {
  return /^(?:skill-folder|skills|plugin)\./u.test(command.type)
}

/** A Tree's switches: the components under test hold the Tree. */
const TREE_SWITCHES = new Set<CommandType>([
  'tree.set-skill',
  'tree.set-plugin',
  'tree.set-plugin-skill',
  'tree.set-own-skill',
  'tree.set-mcp-server',
])

const gone = {ok: false, error: {code: 'not-found', message: 'Gone'}} as const

export function fakeMain(saved: Saved = {}) {
  const folders = [...(saved.folders ?? [])]
  const plugins = [...(saved.plugins ?? [])]
  const ownScans = [...(saved.ownSkills ?? [])]
  const sent: Command[] = []
  const listeners = new Set<(event: AppEvent) => void>()

  function library() {
    return structuredClone({folders, plugins})
  }

  function publish(event: AppEvent) {
    for (const listener of listeners) listener(event)
  }

  function changed() {
    publish({
      type: 'SKILLS_CHANGED',
      skills: library(),
      clashes: [],
      newParts: [],
    })
  }

  function addFolder(
    entry: SkillFolderEntry | null | undefined
  ): CommandOutcome<CommandType> {
    if (entry) {
      folders.push(entry)
      changed()
    }

    return {ok: true, value: {entry: entry ?? null}}
  }

  function addPlugin(folder: string): CommandOutcome<CommandType> {
    const found = saved.found ?? pluginFound({folder})

    const entry: PluginEntry = {
      id: crypto.randomUUID(),
      folder,
      name: found.name,
      onInNewTrees: true,
      skills: found.skills,
      mcpServers: found.mcpServers.map(server => ({
        ...server,
        id: `${found.name}-${server.name}`.toLowerCase(),
        toReview: false,
        onInTrees: 0,
      })),
      unsupported: found.unsupported,
      missing: false,
    }

    plugins.push(entry)
    changed()

    return {ok: true, value: entry}
  }

  function change<T extends SkillFolderEntry | PluginEntry>(
    entries: T[],
    id: string,
    edit: (entry: T) => T
  ): CommandOutcome<CommandType> {
    const index = entries.findIndex(entry => entry.id === id)
    const found = entries[index]

    if (!found) return gone

    const next = edit(found)

    entries[index] = next
    changed()

    const value: SkillFolderEntry | PluginEntry = next

    return {ok: true, value}
  }

  function remove(entries: {id: string}[], id: string) {
    const index = entries.findIndex(entry => entry.id === id)

    if (index === -1) return gone

    entries.splice(index, 1)
    changed()

    return {ok: true, value: {}} as const
  }

  function answer(command: LibraryCommand): CommandOutcome<CommandType> {
    switch (command.type) {
      case 'skill-folder.add':
        return addFolder(
          command.folder === null
            ? saved.picked
            : saved.vendorFolders?.[command.folder]
        )

      case 'skill-folder.set-on-in-new-trees':
        return change(folders, command.id, entry => ({
          ...entry,
          onInNewTrees: command.on,
        }))

      case 'skill-folder.delete':
        return remove(folders, command.id)

      case 'skills.rescan':
        return {ok: true, value: saved.rescanned ?? library()}

      case 'plugin.read':
        return {ok: true, value: {found: saved.found ?? null}}

      case 'plugin.add':
        return addPlugin(command.folder)

      case 'plugin.set-on-in-new-trees':
        return change(plugins, command.id, entry => ({
          ...entry,
          onInNewTrees: command.on,
        }))

      case 'plugin.delete':
        return remove(plugins, command.id)

      case 'plugin.accept-changes':
        return change(plugins, command.id, entry => ({
          ...entry,
          mcpServers: entry.mcpServers.map(server => ({
            ...server,
            toReview: false,
          })),
        }))

      default:
        throw new Error('Unknown library command.')
    }
  }

  const bridge: Bridge = {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a test fake: each answer matches its command by hand
    send: (async (command: Command) => {
      sent.push(command)

      if (saved.refuses?.includes(command.type)) {
        return {
          ok: false,
          error: {code: 'handler-failed', message: 'The disk is full.'},
        }
      }

      if (command.type === 'tree.own-skills') {
        const skills = ownScans.length > 1 ? ownScans.shift() : ownScans[0]

        return {ok: true, value: {skills: skills ?? []}}
      }

      if (TREE_SWITCHES.has(command.type)) {
        return {ok: true, value: {clashes: saved.clashes ?? []}}
      }

      if (!isLibraryCommand(command)) {
        throw new Error(`Not faked: ${command.type}`)
      }

      return answer(command)
    }) as Bridge['send'],
    subscribe: listener => {
      listeners.add(listener)
      listener({
        type: 'SNAPSHOT',
        app: {version: '0.0.0'},
        replies: [],
        approvals: [],
        adminAsks: [],
        providers: saved.providers ?? BOTH_KNOWN,
        models: {claude: [], chatgpt: []},
        usage: {claude: null, chatgpt: null},
        lastModel: null,
        signIn: null,
        settings: {...DEFAULT_SETTINGS},
        systemPrompts: {entries: [...PRESETS]},
        mcpServers: {entries: []},
        mcpServerStatus: [...(saved.status ?? [])],
        missingPrograms: [...(saved.missingPrograms ?? [])],
        skills: library(),
        disk: {level: 'ok'},
        crash: null,
        layout: DEFAULT_LAYOUT,
        themes: BUILT_IN_THEMES,
      })

      return () => listeners.delete(listener)
    },
    registerDroppedFile: async () => ({ok: true, id: crypto.randomUUID()}),
  }

  function sentBesidesRescan() {
    return sent.filter(command => command.type !== 'skills.rescan')
  }

  return {...bridge, sent, sentBesidesRescan, publish, plugins}
}
