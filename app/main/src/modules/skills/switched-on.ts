import type {Database} from '#modules/database/main'
import type {SkillRef} from '#modules/trees/main'
import type {Gained} from './plugins'
import type {
  NamedSkill,
  NewPluginPart,
  PluginEntry,
  PluginSkillRef,
  Skill,
  SkillClash,
  SkillOrigin,
} from '@uz/contract/skills'

import {schema} from '#modules/database/main'
import {switchSkillsOff, switchSkillsOn} from '#modules/trees/main'
import {calledAs, clashKeys} from '@uz/contract/skills'
import {and, eq, inArray} from 'drizzle-orm'

import {scanSkillFolder} from './scan'
import {namedIn} from './skill-namespaces'

const {
  skillFolders,
  plugins,
  mcpServers,
  treeSkills,
  treePluginSkills,
  treeMcpServers,
  treePlugins,
  treeOwnSkills,
} = schema

type Reader = Pick<Database, 'select'>

/** A Skill a Tree can switch, by the name the Model knows it by. */
export interface Switchable<Ref extends SkillRef = SkillRef> {
  ref: Ref
  calledAs: string
  /** Two Skills that share one can't both be on in a Tree. */
  keys: string[]
  origin: SkillOrigin
}

export function sameRef(a: SkillRef, b: SkillRef) {
  if ('path' in a || 'path' in b) {
    return 'path' in a && 'path' in b && a.path === b.path
  }

  return (
    a.name === b.name &&
    ('folderId' in a
      ? 'folderId' in b && a.folderId === b.folderId
      : 'pluginId' in b && a.pluginId === b.pluginId)
  )
}

/** The Skills in `on` that can't be on in a Tree with `skill`. */
export function clashesWith(skill: Switchable, on: Switchable[]) {
  return on.filter(
    other =>
      other.keys.some(key => skill.keys.includes(key)) &&
      !sameRef(other.ref, skill.ref)
  )
}

export function folderSkill(
  folderId: string,
  skill: NamedSkill,
  folder: string
): Switchable {
  return {
    ref: {folderId, name: skill.name},
    calledAs: calledAs(skill),
    keys: clashKeys(skill),
    origin: {type: 'folder', folder},
  }
}

/**
 * Named as its folder's scan names it now, plainly when it isn't there;
 * `scans` keeps each folder's scan for the next call.
 */
export function scannedFolderSkill(
  folderId: string,
  name: string,
  folder: string,
  scans = new Map<string, Skill[]>()
) {
  const skills = scans.get(folder) ?? scanSkillFolder(folder).skills
  scans.set(folder, skills)

  return folderSkill(
    folderId,
    skills.find(skill => skill.name === name) ?? {name, namespace: null},
    folder
  )
}

/** One of the Tree's own Skills, named as its last scan found it. */
export function ownSkill(skill: NamedSkill & {path: string}): Switchable {
  return {
    ref: {path: skill.path},
    calledAs: calledAs(skill),
    keys: clashKeys(skill),
    origin: {type: 'tree', path: skill.path},
  }
}

export function pluginSkill(
  plugin: Pick<PluginEntry, 'id' | 'name' | 'folder'>,
  skill: NamedSkill
): Switchable<PluginSkillRef> {
  return {
    ref: {pluginId: plugin.id, name: skill.name},
    calledAs: calledAs(skill),
    keys: clashKeys(skill),
    origin: {type: 'plugin', name: plugin.name, folder: plugin.folder},
  }
}

/**
 * Each Skill on in the Tree, with when its folder or Plugin was added to the
 * library.
 */
function onInTreeAdded(db: Reader, treeId: string) {
  const ofFolders = db
    .select({
      folderId: treeSkills.skillFolderId,
      name: treeSkills.name,
      folder: skillFolders.folder,
      addedAt: skillFolders.createdAt,
    })
    .from(treeSkills)
    .innerJoin(skillFolders, eq(skillFolders.id, treeSkills.skillFolderId))
    .where(eq(treeSkills.treeId, treeId))
    .all()

  const ofPlugins = db
    .select({name: treePluginSkills.name, plugin: plugins})
    .from(treePluginSkills)
    .innerJoin(plugins, eq(plugins.id, treePluginSkills.pluginId))
    .where(eq(treePluginSkills.treeId, treeId))
    .all()

  const ofOwn = db
    .select()
    .from(treeOwnSkills)
    .where(and(eq(treeOwnSkills.treeId, treeId), eq(treeOwnSkills.on, true)))
    .all()

  const scans = new Map<string, Skill[]>()

  return [
    ...ofOwn.map(row => ({skill: ownSkill(row), addedAt: row.createdAt})),
    ...ofFolders.map(({folderId, name, folder, addedAt}) => ({
      skill: scannedFolderSkill(folderId, name, folder, scans),
      addedAt,
    })),
    ...ofPlugins.map(({name, plugin}) => ({
      skill: pluginSkill(plugin, namedIn(plugin, name)),
      addedAt: plugin.createdAt,
    })),
  ]
}

export function onInTree(db: Reader, treeId: string): Switchable[] {
  return onInTreeAdded(db, treeId).map(({skill}) => skill)
}

/** Its clashes, and what to switch off: of two on with one key, the newer. */
function settleTree(db: Database, treeId: string) {
  const kept: Switchable[] = []
  const off: Switchable[] = []
  const clashes: SkillClash[] = []

  const byAge = onInTreeAdded(db, treeId).toSorted(
    (a, b) => a.addedAt.getTime() - b.addedAt.getTime()
  )

  for (const {skill} of byAge) {
    const [older] = clashesWith(skill, kept)

    if (older) {
      off.push(skill)
      clashes.push({name: skill.calledAs, on: older.origin, off: skill.origin})
    } else {
      kept.push(skill)
    }
  }

  return {off, clashes}
}

/**
 * In each Tree with a Skill of these Plugins on, switches off the newer of
 * any two on with one key. Each clash once, with the Trees it switched.
 */
export function settleClashes(db: Database, pluginIds: string[]) {
  if (pluginIds.length === 0) return {clashes: [], treeIds: []}

  const treeIds = db
    .selectDistinct({treeId: treePluginSkills.treeId})
    .from(treePluginSkills)
    .where(inArray(treePluginSkills.pluginId, pluginIds))
    .all()
    .map(row => row.treeId)
    .toSorted()

  const clashes = new Map<string, SkillClash>()
  const switched: string[] = []

  for (const treeId of treeIds) {
    const settled = settleTree(db, treeId)

    if (settled.off.length === 0) continue

    switchSkillsOff(
      db,
      treeId,
      settled.off.map(skill => skill.ref)
    )
    switched.push(treeId)

    for (const clash of settled.clashes) {
      clashes.set(JSON.stringify(clash), clash)
    }
  }

  return {clashes: [...clashes.values()], treeIds: switched}
}

function treesOn(db: Database, pluginId: string) {
  const whole = db
    .select({treeId: treePlugins.treeId})
    .from(treePlugins)
    .where(eq(treePlugins.pluginId, pluginId))
    .all()
    .map(row => row.treeId)

  const withSkills = db
    .select({treeId: treePluginSkills.treeId})
    .from(treePluginSkills)
    .where(eq(treePluginSkills.pluginId, pluginId))
    .all()

  const withServers = db
    .select({treeId: treeMcpServers.treeId})
    .from(treeMcpServers)
    .innerJoin(mcpServers, eq(mcpServers.serverId, treeMcpServers.serverId))
    .where(eq(mcpServers.pluginId, pluginId))
    .all()

  const partly = new Set(
    [...withSkills, ...withServers].flatMap(({treeId}) =>
      whole.includes(treeId) ? [] : [treeId]
    )
  )

  return {whole, partly: [...partly]}
}

function isOn(db: Database, treeId: string, skill: Switchable) {
  return onInTree(db, treeId).some(other => sameRef(other.ref, skill.ref))
}

/**
 * Switches on each Skill a Plugin gained in every Tree with it on whole, but
 * for one a Skill on there has the name of. A part stays off where only some
 * of the Plugin's are on, and is named once.
 */
export function takeInGains(db: Database, gained: Gained[]) {
  const clashes = new Map<string, SkillClash>()
  const newParts: NewPluginPart[] = []
  const treeIds = new Set<string>()

  for (const {plugin, skills, servers} of gained) {
    const {whole, partly} = treesOn(db, plugin.id)

    for (const name of skills) {
      const skill = pluginSkill(plugin, namedIn(plugin, name))

      for (const treeId of whole) {
        const on = onInTree(db, treeId)

        if (on.some(other => sameRef(other.ref, skill.ref))) continue

        const [kept] = clashesWith(skill, on)

        if (kept) {
          const clash = {
            name: skill.calledAs,
            on: kept.origin,
            off: skill.origin,
          }

          clashes.set(JSON.stringify(clash), clash)
        } else {
          switchSkillsOn(db, treeId, [skill.ref])
          treeIds.add(treeId)
        }
      }

      if (partly.some(treeId => !isOn(db, treeId, skill))) {
        newParts.push({plugin: plugin.name, type: 'skill', name})
      }
    }

    if (partly.length > 0) {
      newParts.push(
        ...servers.map((name): NewPluginPart => ({
          plugin: plugin.name,
          type: 'mcp-server',
          name,
        }))
      )
    }
  }

  return {clashes: [...clashes.values()], newParts, treeIds: [...treeIds]}
}
