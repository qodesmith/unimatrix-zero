import type {Answers} from '#modules/test-main/main'
import type {FakeSnapshot} from './fake-tree-files'
import type {CommandOutcome} from '@uz/contract/commands'
import type {AppEvent} from '@uz/contract/events'
import type {PluginEntry, Skill, SkillFolderEntry} from '@uz/contract/skills'
import type {Tree} from '@uz/contract/trees'
import type {Reply} from '@uz/contract/turns'

import {clashKeys} from '@uz/contract/skills'

import {fakeOwnSkills} from './fake-own-skills'

type ChangeTree = (
  treeId: string,
  edit: (tree: Tree) => Tree
) => CommandOutcome<'tree.open'>

interface FakeSkillsInput {
  folders: SkillFolderEntry[]
  plugins: PluginEntry[]
  trees: Tree[]
  replies: Reply[]
  snapshots: Record<string, FakeSnapshot>
  publish: (event: AppEvent) => void
  changeTree: ChangeTree
}

const gone = {ok: false, error: {code: 'not-found', message: 'Gone'}} as const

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
  function switchTree(
    treeId: string,
    edit: (tree: Tree) => Tree
  ): CommandOutcome<'tree.set-skill'> {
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

  const answers: Answers = {
    ...fakeOwnSkills({folders, plugins, trees, replies, snapshots, changeTree}),
    'skill-folder.add': () => ({ok: true, value: {entry: null}}),
    'skill-folder.set-on-in-new-trees': ({id, on}) =>
      change(folders, id, entry => ({...entry, onInNewTrees: on})),
    'skill-folder.delete': ({id}) => remove(folders, id),
    'skills.rescan': () => ({ok: true, value: library()}),
    'plugin.read': () => ({ok: true, value: {found: null}}),
    'plugin.add': () => gone,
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
    'tree.set-skill': ({treeId, folderId, name, on}) =>
      switchTree(treeId, tree => {
        const others = tree.folderSkills.filter(
          ref => ref.folderId !== folderId || ref.name !== name
        )

        return {
          ...tree,
          folderSkills: on ? [...others, {folderId, name}] : others,
        }
      }),
    'tree.set-plugin': ({treeId, pluginId, on}) =>
      switchTree(treeId, tree => setPlugin(tree, pluginId, on)),
    'tree.set-plugin-skill': ({treeId, pluginId, name, on}) => {
      const plugin = plugins.find(each => each.id === pluginId)

      if (!plugin) return gone

      return switchTree(treeId, tree => {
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
    },
  }

  return {answers, switchServer}
}
