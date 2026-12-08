import type {Switchable} from '#modules/skills/main'
import type {HandlerDeps, Handlers} from './handlers'
import type {SkillClash} from '@uz/contract/skills'

import {clashesWith} from '#modules/skills/main'

import {NotFoundError, found} from './not-found'

type SkillCommand =
  | `skill-folder.${string}`
  | `plugin.${string}`
  | 'skills.rescan'
  | 'tree.set-skill'
  | 'tree.set-plugin'
  | 'tree.set-plugin-skill'
  | 'tree.set-own-skill'
  | 'tree.own-skills'

const FOLDER_GONE = 'That Skill folder is no longer in the library.'

const PLUGIN_GONE = 'That Plugin is no longer in the library.'

const OWN_SKILL_GONE = "That Skill isn't in this Tree's files."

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

/**
 * A part switched off ends its Plugin being on whole; one switched on records
 * it once each part is on, or off for a Skill on with its name.
 */
export function settlePluginWhole(
  deps: HandlerDeps,
  {treeId, pluginId, on}: {treeId: string; pluginId: string; on: boolean}
) {
  return deps.trees.setPluginWhole(
    treeId,
    pluginId,
    on && deps.skills.wholeIn(treeId, pluginId)
  )
}

/** On, it switches off every other on Skill the Model calls the same. */
function switchSkill(
  deps: HandlerDeps,
  {treeId, skill, on}: {treeId: string; skill: Switchable; on: boolean}
) {
  const clashing = on ? clashesWith(skill, deps.skills.switchedOn(treeId)) : []

  const switched = found(
    deps.trees.switchSkills(
      treeId,
      on
        ? {on: [skill.ref], off: clashing.map(other => other.ref)}
        : {on: [], off: [skill.ref]}
    )
  )

  const tree =
    'pluginId' in skill.ref
      ? found(
          settlePluginWhole(deps, {treeId, pluginId: skill.ref.pluginId, on})
        )
      : switched

  deps.publish({type: 'TREE_CHANGED', tree})

  const clashes: SkillClash[] = clashing.map(other => ({
    name: other.calledAs,
    on: skill.origin,
    off: other.origin,
  }))

  return {tree, clashes}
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

  'skills.rescan': (_command, {skills}) => skills.rescan(),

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

  'tree.set-own-skill': ({treeId, path, on}, deps) =>
    switchSkill(deps, {
      treeId,
      skill: inLibrary(deps.skills.ownSwitchable(treeId, path), OWN_SKILL_GONE),
      on,
    }),

  'tree.own-skills': ({treeId, replyId}, {skills, treeFiles}) => ({
    skills: skills.ownSkills(treeId, treeFiles.threadFolder(treeId, replyId)),
  }),

  'tree.set-skill': ({treeId, folderId, name, on}, deps) =>
    switchSkill(deps, {
      treeId,
      skill: inLibrary(deps.skills.switchable({folderId, name}), FOLDER_GONE),
      on,
    }),

  /** On, it leaves off each of its Skills the Model calls as one on already. */
  'tree.set-plugin': ({treeId, pluginId, on}, deps) => {
    const parts = inLibrary(deps.skills.pluginParts(pluginId))
    const switchedOn = on ? deps.skills.switchedOn(treeId) : []

    const clashes: SkillClash[] = parts.skills.flatMap(skill =>
      clashesWith(skill, switchedOn).map(other => ({
        name: skill.calledAs,
        on: other.origin,
        off: skill.origin,
      }))
    )

    const skillNames = parts.skills
      .filter(skill => clashesWith(skill, switchedOn).length === 0)
      .map(skill => skill.ref.name)

    const tree = found(
      deps.trees.setPlugin(treeId, {id: pluginId, skillNames}, on)
    )

    deps.publish({type: 'TREE_CHANGED', tree})

    if (on) deps.mcp.check(parts.servers)

    if (parts.held) publishLibrary(deps)

    return {tree, clashes}
  },

  'tree.set-plugin-skill': ({treeId, pluginId, name, on}, deps) =>
    switchSkill(deps, {
      treeId,
      skill: inLibrary(deps.skills.switchable({pluginId, name})),
      on,
    }),
} satisfies Pick<Handlers, Extract<keyof Handlers, SkillCommand>>
