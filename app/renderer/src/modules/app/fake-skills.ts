import type {OwnSkillCommand} from './fake-own-skills'
import type {FakeSnapshot} from './fake-tree-files'
import type {Command, CommandOutcome, CommandType} from '@uz/contract/commands'
import type {AppEvent} from '@uz/contract/events'
import type {PluginEntry, Skill, SkillFolderEntry} from '@uz/contract/skills'
import type {Tree} from '@uz/contract/trees'
import type {Reply} from '@uz/contract/turns'

import {clashKeys} from '@uz/contract/skills'

import {fakeOwnSkills, isOwnSkillCommand} from './fake-own-skills'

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
  'tree.set-own-skill',
  'tree.own-skills',
])

type LibraryCommand = Extract<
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

export type SkillCommand = LibraryCommand | OwnSkillCommand

export function isSkillCommand(command: Command): command is SkillCommand {
  return SKILL_COMMANDS.has(command.type)
}

type ChangeTree = (
  treeId: string,
  edit: (tree: Tree) => Tree
) => CommandOutcome<CommandType>

interface FakeSkillsInput {
  folders: SkillFolderEntry[]
  plugins: PluginEntry[]
  trees: Tree[]
  replies: Reply[]
  /** By Reply id: each one's Working copy. */
  snapshots: Record<string, FakeSnapshot>
  publish: (event: AppEvent) => void
  changeTree: ChangeTree
}

const gone = {ok: false, error: {code: 'not-found', message: 'Gone'}} as const

/** Of Skills that can't both be on, a folder's before a Plugin's. */
export function skillsForNewTree(
  folders: SkillFolderEntry[],
  plugins: PluginEntry[],
  libraryServerIds: string[]
): Pick<
  Tree,
  'folderSkills' | 'pluginSkills' | 'mcpServerIds' | 'wholePluginIds'
> {
  const on = plugins.filter(plugin => plugin.onInNewTrees)
  const taken = new Set<string>()

  function first(skill: Skill) {
    const keys = clashKeys(skill)

    if (keys.some(key => taken.has(key))) return false

    for (const key of keys) taken.add(key)

    return true
  }

  return {
    folderSkills: folders.flatMap(folder =>
      folder.onInNewTrees
        ? folder.skills
            .filter(skill => first(skill))
            .map(({name}) => ({folderId: folder.id, name}))
        : []
    ),
    pluginSkills: on.flatMap(plugin =>
      plugin.skills
        .filter(skill => first(skill))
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
    wholePluginIds: on.map(plugin => plugin.id),
  }
}

export function fakeSkills({
  folders,
  plugins,
  trees,
  replies,
  snapshots,
  publish,
  changeTree,
}: FakeSkillsInput) {
  const answerOwn = fakeOwnSkills({
    folders,
    plugins,
    trees,
    replies,
    snapshots,
    changeTree,
  })

  /** Its Skill switches answer with the Tree and what they switched off. */
  function switchTree(
    treeId: string,
    edit: (tree: Tree) => Tree
  ): CommandOutcome<CommandType> {
    const found = trees.find(tree => tree.id === treeId)

    if (!found) return gone

    const tree = edit(found)

    changeTree(treeId, () => tree)

    return {ok: true, value: {tree, clashes: []}}
  }

  function library() {
    return structuredClone({folders, plugins})
  }

  function changed() {
    publish({
      type: 'SKILLS_CHANGED',
      skills: library(),
      clashes: [],
      newParts: [],
    })
  }

  /**
   * Each of its Skills on, or off for one on with its name, and each server it
   * has in use on.
   */
  function isWhole(tree: Tree, plugin: PluginEntry) {
    const refs = [...tree.folderSkills, ...tree.pluginSkills]

    const keysOn = new Set(
      [...folders, ...plugins].flatMap(entry =>
        entry.skills.flatMap(skill =>
          refs.some(
            ref =>
              ref.name === skill.name &&
              ('folderId' in ref ? ref.folderId : ref.pluginId) === entry.id
          )
            ? clashKeys(skill)
            : []
        )
      )
    )

    return (
      plugin.skills.every(skill =>
        clashKeys(skill).some(key => keysOn.has(key))
      ) &&
      plugin.mcpServers.every(
        server => server.toReview || tree.mcpServerIds.includes(server.id)
      )
    )
  }

  /** A part switched off ends it being on whole; one on records it once whole. */
  function settleWhole(tree: Tree, plugin: PluginEntry, on: boolean): Tree {
    const others = tree.wholePluginIds.filter(id => id !== plugin.id)

    return {
      ...tree,
      wholePluginIds:
        on && isWhole(tree, plugin) ? [...others, plugin.id] : others,
    }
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

    const otherWhole = tree.wholePluginIds.filter(id => id !== pluginId)

    return {
      ...tree,
      pluginSkills: on ? [...otherSkills, ...skills] : otherSkills,
      mcpServerIds: on ? [...otherServers, ...servers] : otherServers,
      wholePluginIds: on ? [...otherWhole, pluginId] : otherWhole,
    }
  }

  /** Null for a library server's switch. */
  function switchServer(serverId: string, on: boolean) {
    const plugin = plugins.find(each =>
      each.mcpServers.some(server => server.id === serverId)
    )

    if (!plugin) return null

    return (tree: Tree) => {
      const others = tree.mcpServerIds.filter(id => id !== serverId)

      return settleWhole(
        {...tree, mcpServerIds: on ? [...others, serverId] : others},
        plugin,
        on
      )
    }
  }

  function answerLibrary(command: LibraryCommand): CommandOutcome<CommandType> {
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
        const plugin = plugins.find(each => each.id === pluginId)

        if (!plugin) return gone

        return switchTree(command.treeId, tree => {
          const others = tree.pluginSkills.filter(
            ref => ref.pluginId !== pluginId || ref.name !== name
          )

          return settleWhole(
            {
              ...tree,
              pluginSkills: on ? [...others, {pluginId, name}] : others,
            },
            plugin,
            on
          )
        })
      }

      default:
        throw new Error('Unknown Skill command.')
    }
  }

  function answer(command: SkillCommand) {
    return isOwnSkillCommand(command)
      ? answerOwn(command)
      : answerLibrary(command)
  }

  return {answer, switchServer}
}
