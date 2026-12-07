import type {Database} from '#modules/database/main'
import type {SkillRef} from '#modules/trees/main'
import type {PluginEntry, SkillClash, SkillOrigin} from '@uz/contract/skills'

import {schema} from '#modules/database/main'
import {switchSkillsOff} from '#modules/trees/main'
import {calledAs, clashKey} from '@uz/contract/skills'
import {eq, inArray} from 'drizzle-orm'

const {skillFolders, plugins, treeSkills, treePluginSkills} = schema

/** A Skill a Tree can switch, by the name the Model knows it by. */
export interface Switchable {
  ref: SkillRef
  calledAs: string
  /** Two Skills with one can't both be on in a Tree. */
  key: string
  origin: SkillOrigin
}

export function sameRef(a: SkillRef, b: SkillRef) {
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
    other => other.key === skill.key && !sameRef(other.ref, skill.ref)
  )
}

export function folderSkill(
  folderId: string,
  name: string,
  folder: string
): Switchable {
  return {
    ref: {folderId, name},
    calledAs: name,
    key: clashKey(name, null),
    origin: {type: 'folder', folder},
  }
}

export function pluginSkill(
  plugin: Pick<PluginEntry, 'id' | 'name' | 'namespaced' | 'folder'>,
  name: string
): Switchable {
  return {
    ref: {pluginId: plugin.id, name},
    calledAs: calledAs(name, plugin),
    key: clashKey(name, plugin),
    origin: {type: 'plugin', name: plugin.name, folder: plugin.folder},
  }
}

/**
 * Each Skill on in the Tree, with when its folder or Plugin was added to the
 * library.
 */
function onInTreeAdded(db: Database, treeId: string) {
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

  return [
    ...ofFolders.map(({folderId, name, folder, addedAt}) => ({
      skill: folderSkill(folderId, name, folder),
      addedAt,
    })),
    ...ofPlugins.map(({name, plugin}) => ({
      skill: pluginSkill(plugin, name),
      addedAt: plugin.createdAt,
    })),
  ]
}

export function onInTree(db: Database, treeId: string): Switchable[] {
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
