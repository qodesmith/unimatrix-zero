import type {HandlerDeps, Handlers} from './handlers'

import {NotFoundError, found} from './not-found'

type SkillCommand =
  | `skill-folder.${string}`
  | `plugin.${string}`
  | 'skills.rescan'
  | 'tree.set-skill'
  | 'tree.set-plugin'
  | 'tree.set-plugin-skill'

const FOLDER_GONE = 'That Skill folder is no longer in the library.'

const PLUGIN_GONE = 'That Plugin is no longer in the library.'

function inLibrary<T>(value: T | null, gone = PLUGIN_GONE): T {
  if (value === null) throw new NotFoundError(gone)

  return value
}

function publishLibrary({skills, publish}: HandlerDeps) {
  publish(skills.libraryChanged())
}

function publishTrees(treeIds: string[], {trees, publish}: HandlerDeps) {
  for (const treeId of treeIds) {
    const tree = trees.get(treeId)

    if (tree) publish({type: 'TREE_CHANGED', tree})
  }
}

/** A Plugin's servers are MCP servers too: their notes and statuses change. */
function publishServers({mcp, publish}: HandlerDeps) {
  publish(mcp.libraryChanged())
}

export const skillHandlers = {
  'skill-folder.add': async ({folder}, deps) => {
    const entry = await deps.skills.addFolder(folder)

    if (entry) publishLibrary(deps)

    return {entry}
  },

  'skill-folder.set-on-in-new-trees': ({id, on}, deps) => {
    const entry = inLibrary(
      deps.skills.setFolderOnInNewTrees(id, on),
      FOLDER_GONE
    )

    publishLibrary(deps)

    return entry
  },

  'skill-folder.delete': ({id}, deps) => {
    const deleted = inLibrary(deps.skills.deleteFolder(id), FOLDER_GONE)
    publishLibrary(deps)
    publishTrees(deleted.treeIds, deps)

    return {}
  },

  'skills.rescan': (_command, deps) => {
    const skills = deps.skills.rescan()
    deps.publish({type: 'SKILLS_CHANGED', skills})

    return skills
  },

  'plugin.read': async (_command, {skills}) => ({
    found: await skills.readPlugin(),
  }),

  'plugin.add': async ({folder}, deps) => {
    const {entry, servers} = await deps.skills.addPlugin(folder)
    publishLibrary(deps)
    publishServers(deps)
    deps.mcp.check(servers)

    return entry
  },

  'plugin.set-on-in-new-trees': ({id, on}, deps) => {
    const servers = inLibrary(deps.skills.setPluginOnInNewTrees(id, on))
    publishLibrary(deps)
    deps.mcp.check(servers)

    return inLibrary(deps.skills.pluginEntry(id))
  },

  'plugin.delete': ({id}, deps) => {
    const deleted = inLibrary(deps.skills.deletePlugin(id))

    for (const serverId of deleted.serverIds) deps.mcp.forgetStatus(serverId)

    publishLibrary(deps)
    publishServers(deps)
    publishTrees(deleted.treeIds, deps)

    return {}
  },

  'plugin.accept-changes': ({id}, deps) => {
    const accepted = inLibrary(deps.skills.acceptChanges(id))
    publishLibrary(deps)

    const inUse = deps.mcpServers.inUse()
    deps.mcp.check(
      accepted.filter(server => inUse.some(each => each.id === server.id))
    )

    return inLibrary(deps.skills.pluginEntry(id))
  },

  'tree.set-skill': ({treeId, name, on}, {trees, publish}) => {
    const tree = found(trees.setSkill(treeId, name, on))
    publish({type: 'TREE_CHANGED', tree})

    return tree
  },

  'tree.set-plugin': ({treeId, pluginId, on}, deps) => {
    const parts = inLibrary(deps.skills.pluginParts(pluginId))
    const plugin = {id: pluginId, skillNames: parts.skillNames}
    const tree = found(deps.trees.setPlugin(treeId, plugin, on))
    deps.publish({type: 'TREE_CHANGED', tree})

    if (on) deps.mcp.check(parts.servers)

    return tree
  },

  'tree.set-plugin-skill': ({treeId, pluginId, name, on}, deps) => {
    inLibrary(deps.skills.pluginEntry(pluginId))

    const tree = found(deps.trees.setPluginSkill(treeId, {pluginId, name}, on))
    deps.publish({type: 'TREE_CHANGED', tree})

    return tree
  },
} satisfies Pick<Handlers, Extract<keyof Handlers, SkillCommand>>
