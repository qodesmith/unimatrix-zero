import type {Command, CommandOutcome, CommandType} from '@uz/contract/commands'
import type {AppEvent} from '@uz/contract/events'
import type {PluginEntry, SkillFolderEntry} from '@uz/contract/skills'
import type {Tree} from '@uz/contract/trees'

import {calledAs, sameCall} from '@uz/contract/skills'

const SKILL_COMMANDS = new Set<CommandType>([
  'skill-folder.add',
  'skill-folder.set-on-in-new-trees',
  'skill-folder.delete',
  'skills.rescan',
  'plugin.read',
  'plugin.add',
  'plugin.set-on-in-new-trees',
  'plugin.delete',
  'plugin.accept-changes',
  'tree.set-skill',
  'tree.set-plugin',
  'tree.set-plugin-skill',
])

export type SkillCommand = Extract<
  Command,
  {
    type:
      | `skill-folder.${string}`
      | 'skills.rescan'
      | `plugin.${string}`
      | 'tree.set-skill'
      | 'tree.set-plugin'
      | 'tree.set-plugin-skill'
  }
>

export function isSkillCommand(command: Command): command is SkillCommand {
  return SKILL_COMMANDS.has(command.type)
}

type SwitchTree = (
  treeId: string,
  edit: (tree: Tree) => Tree
) => CommandOutcome<CommandType>

interface FakeSkillsInput {
  folders: SkillFolderEntry[]
  plugins: PluginEntry[]
  publish: (event: AppEvent) => void
  switchTree: SwitchTree
}

const gone = {ok: false, error: {code: 'not-found', message: 'Gone'}} as const

/** Of Skills the Model would call the same, a folder's before a Plugin's. */
export function skillsForNewTree(
  folders: SkillFolderEntry[],
  plugins: PluginEntry[],
  libraryServerIds: string[]
): Pick<Tree, 'folderSkills' | 'pluginSkills' | 'mcpServerIds'> {
  const on = plugins.filter(plugin => plugin.onInNewTrees)
  const taken: string[] = []

  function first(called: string) {
    if (taken.some(name => sameCall(name, called))) return false

    taken.push(called)

    return true
  }

  return {
    folderSkills: folders.flatMap(folder =>
      folder.onInNewTrees
        ? folder.skills
            .filter(({name}) => first(name))
            .map(({name}) => ({folderId: folder.id, name}))
        : []
    ),
    pluginSkills: on.flatMap(plugin =>
      plugin.skills
        .filter(({name}) => first(calledAs(name, plugin)))
        .map(({name}) => ({pluginId: plugin.id, name}))
    ),
    mcpServerIds: [
      ...libraryServerIds,
      ...on.flatMap(plugin =>
        plugin.mcpServers.flatMap(server =>
          server.toReview ? [] : [server.id]
        )
      ),
    ],
  }
}

export function fakeSkills({
  folders,
  plugins,
  publish,
  switchTree,
}: FakeSkillsInput) {
  function library() {
    return structuredClone({folders, plugins})
  }

  function changed() {
    publish({type: 'SKILLS_CHANGED', skills: library()})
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
    const value: SkillFolderEntry | PluginEntry = next

    entries[index] = next
    changed()

    return {ok: true, value}
  }

  function remove(entries: {id: string}[], id: string) {
    const index = entries.findIndex(entry => entry.id === id)

    if (index === -1) return gone

    entries.splice(index, 1)
    changed()

    return {ok: true, value: {}} as const
  }

  function setPlugin(tree: Tree, pluginId: string, on: boolean): Tree {
    const plugin = plugins.find(found => found.id === pluginId)
    const skills = plugin?.skills.map(({name}) => ({pluginId, name})) ?? []
    const servers = plugin?.mcpServers.map(({id}) => id) ?? []

    const otherSkills = tree.pluginSkills.filter(
      ref => ref.pluginId !== pluginId
    )

    const otherServers = tree.mcpServerIds.filter(id => !servers.includes(id))

    return {
      ...tree,
      pluginSkills: on ? [...otherSkills, ...skills] : otherSkills,
      mcpServerIds: on ? [...otherServers, ...servers] : otherServers,
    }
  }

  return (command: SkillCommand): CommandOutcome<CommandType> => {
    switch (command.type) {
      case 'skill-folder.add':
        return {ok: true, value: {entry: null}}

      case 'skill-folder.set-on-in-new-trees':
        return change(folders, command.id, entry => ({
          ...entry,
          onInNewTrees: command.on,
        }))

      case 'skill-folder.delete':
        return remove(folders, command.id)

      case 'skills.rescan':
        return {ok: true, value: library()}

      case 'plugin.read':
        return {ok: true, value: {found: null}}

      case 'plugin.add':
        return gone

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

      case 'tree.set-skill': {
        const {folderId, name, on} = command

        return switchTree(command.treeId, tree => {
          const others = tree.folderSkills.filter(
            ref => ref.folderId !== folderId || ref.name !== name
          )

          return {
            ...tree,
            folderSkills: on ? [...others, {folderId, name}] : others,
          }
        })
      }

      case 'tree.set-plugin':
        return switchTree(command.treeId, tree =>
          setPlugin(tree, command.pluginId, command.on)
        )

      case 'tree.set-plugin-skill': {
        const {pluginId, name, on} = command

        return switchTree(command.treeId, tree => {
          const others = tree.pluginSkills.filter(
            ref => ref.pluginId !== pluginId || ref.name !== name
          )

          return {
            ...tree,
            pluginSkills: on ? [...others, {pluginId, name}] : others,
          }
        })
      }

      default:
        throw new Error('Unknown Skill command.')
    }
  }
}
