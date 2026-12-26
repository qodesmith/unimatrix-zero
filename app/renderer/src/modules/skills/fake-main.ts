import type {CommandOutcome, CommandType} from '@uz/contract/commands'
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

import {
  fakeBridge,
  providerStatus,
  refusing,
  savedTree,
  startingState,
} from '#modules/test-main/main'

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
  picked?: SkillFolderEntry | null
  vendorFolders?: Partial<Record<VendorSkillFolder, SkillFolderEntry>>
  found?: PluginFound | null
  rescanned?: SkillLibrary
  status?: McpServerStatus[]
  missingPrograms?: McpMissingProgram[]
  providers?: ProviderStatus[]
  refuses?: CommandType[]
  clashes?: SkillClash[]
  ownSkills?: OwnSkill[][]
}

const gone = {ok: false, error: {code: 'not-found', message: 'Gone'}} as const

export function fakeMain(saved: Saved = {}) {
  const folders = [...(saved.folders ?? [])]
  const plugins = [...(saved.plugins ?? [])]
  const ownScans = [...(saved.ownSkills ?? [])]

  function library() {
    return structuredClone({folders, plugins})
  }

  function changed(): void {
    main.publish({
      type: 'SKILLS_CHANGED',
      skills: library(),
      clashes: [],
      newParts: [],
    })
  }

  function addFolder(
    entry: SkillFolderEntry | null | undefined
  ): CommandOutcome<'skill-folder.add'> {
    if (entry) {
      folders.push(entry)
      changed()
    }

    return {ok: true, value: {entry: entry ?? null}}
  }

  function addPlugin(folder: string): CommandOutcome<'plugin.add'> {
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
  ) {
    const index = entries.findIndex(entry => entry.id === id)
    const found = entries[index]

    if (!found) return gone

    const value = edit(found)

    entries[index] = value
    changed()

    return {ok: true, value} as const
  }

  function remove(entries: {id: string}[], id: string) {
    const index = entries.findIndex(entry => entry.id === id)

    if (index === -1) return gone

    entries.splice(index, 1)
    changed()

    return {ok: true, value: {}} as const
  }

  function switched({treeId}: {treeId: string}) {
    return {
      ok: true,
      value: {tree: savedTree({id: treeId}), clashes: saved.clashes ?? []},
    } as const
  }

  const main = fakeBridge({
    greeting: () =>
      startingState({
        providers: saved.providers ?? [
          providerStatus('claude'),
          providerStatus('chatgpt'),
        ],
        mcpServerStatus: [...(saved.status ?? [])],
        missingPrograms: [...(saved.missingPrograms ?? [])],
        skills: library(),
      }),
    answers: {
      'skill-folder.add': ({folder}) =>
        addFolder(
          folder === null ? saved.picked : saved.vendorFolders?.[folder]
        ),
      'skill-folder.set-on-in-new-trees': ({id, on}) =>
        change(folders, id, entry => ({...entry, onInNewTrees: on})),
      'skill-folder.delete': ({id}) => remove(folders, id),
      'skills.rescan': () => ({ok: true, value: saved.rescanned ?? library()}),
      'plugin.read': () => ({ok: true, value: {found: saved.found ?? null}}),
      'plugin.add': ({folder}) => addPlugin(folder),
      'plugin.set-on-in-new-trees': ({id, on}) =>
        change(plugins, id, entry => ({...entry, onInNewTrees: on})),
      'plugin.delete': ({id}) => remove(plugins, id),
      'plugin.accept-changes': ({id}) =>
        change(plugins, id, entry => ({
          ...entry,
          mcpServers: entry.mcpServers.map(server => ({
            ...server,
            toReview: false,
          })),
        })),
      'tree.own-skills': () => {
        const skills = ownScans.length > 1 ? ownScans.shift() : ownScans[0]

        return {ok: true, value: {skills: skills ?? []}}
      },
      'tree.set-skill': switched,
      'tree.set-plugin': switched,
      'tree.set-plugin-skill': switched,
      'tree.set-own-skill': switched,
      'tree.set-mcp-server': ({treeId}) => ({
        ok: true,
        value: savedTree({id: treeId}),
      }),
      ...refusing(saved.refuses ?? [], 'The disk is full.'),
    },
  })

  function sentBesidesRescan() {
    return main.sent.filter(command => command.type !== 'skills.rescan')
  }

  return {...main, sentBesidesRescan, plugins}
}
