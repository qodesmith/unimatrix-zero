import type {Database} from '#modules/database/main'
import type {OwnSkill, SkillClash} from '@uz/contract/skills'

import {schema} from '#modules/database/main'
import {
  insertOwnSkills,
  renameOwnSkills,
  switchSkillsOff,
} from '#modules/trees/main'
import {OWN_SKILL_FOLDERS, OwnSkillPathSchema} from '@uz/contract/skills'
import {eq} from 'drizzle-orm'
import fs from 'node:fs'
import path from 'node:path'

import {childSkillsIn, oncePerName} from './scan'
import {clashesWith, onInTree, ownSkill, sameRef} from './switched-on'

const {treeOwnSkills} = schema

function realFolder(folder: string) {
  try {
    return fs.realpathSync(folder)
  } catch {
    return folder
  }
}

function pathOf(own: string, skill: {folder: string}) {
  return `${own}/${path.basename(skill.folder)}`
}

/**
 * The Skills in its root's `.agents/skills`, then `.claude/skills`, one per
 * name in each. One whose real folder another before it has is that one, so a
 * `.claude/skills` link to an `.agents/skills` folder is listed once and takes
 * no name from a folder beside it. One whose folder's name no Skill path can
 * hold, such as one with a `\` in it, is left out.
 */
export function ownSkillsIn(workingCopy: string): OwnSkill[] {
  const seen = new Set<string>()

  return OWN_SKILL_FOLDERS.flatMap(own => {
    const folder = path.join(workingCopy, ...own.split('/'))

    const unseen = (childSkillsIn(folder) ?? []).filter(skill => {
      if (!OwnSkillPathSchema.safeParse(pathOf(own, skill)).success) {
        return false
      }

      const real = realFolder(skill.folder)

      if (seen.has(real)) return false

      seen.add(real)

      return true
    })

    return oncePerName(unseen, folder).map(skill => ({
      path: pathOf(own, skill),
      name: skill.name,
      description: skill.description,
      folder: skill.folder,
      namespace: skill.namespace,
    }))
  })
}

/**
 * Records a switch for each Skill no scan found before: on, unless a Skill on
 * in the Tree has its name, the one found first winning between two new ones.
 * A Skill on renamed to the name of another on is switched off, as for a
 * Plugin's. Null when the Tree's switches didn't change.
 */
export function recordOwnSkills(
  db: Database,
  treeId: string,
  found: OwnSkill[]
) {
  return db.transaction(tx => {
    const known = new Map(
      tx
        .select()
        .from(treeOwnSkills)
        .where(eq(treeOwnSkills.treeId, treeId))
        .all()
        .map(row => [row.path, row])
    )

    const renamed = found.filter(skill => {
      const row = known.get(skill.path)

      return (
        row !== undefined &&
        (row.name !== skill.name || row.namespace !== skill.namespace)
      )
    })

    const added = found.filter(skill => !known.has(skill.path))

    if (renamed.length === 0 && added.length === 0) return null

    renameOwnSkills(tx, treeId, renamed)

    const kept = onInTree(tx, treeId)
    const clashes: SkillClash[] = []

    for (const skill of renamed) {
      const switchable = ownSkill(skill)

      const [other] = clashesWith(switchable, kept)

      if (!known.get(skill.path)?.on || !other) continue

      clashes.push({
        name: switchable.calledAs,
        on: other.origin,
        off: switchable.origin,
      })
      switchSkillsOff(tx, treeId, [switchable.ref])
      kept.splice(
        kept.findIndex(each => sameRef(each.ref, switchable.ref)),
        1
      )
    }

    const recorded = added.map(skill => {
      const switchable = ownSkill(skill)
      const isOn = clashesWith(switchable, kept).length === 0

      if (isOn) kept.push(switchable)

      return {
        path: skill.path,
        name: skill.name,
        namespace: skill.namespace,
        on: isOn,
      }
    })

    insertOwnSkills(tx, treeId, recorded)

    return {clashes}
  })
}
