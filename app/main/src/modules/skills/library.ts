import type {Database} from '#modules/database/main'
import type {Skill, SkillFolderEntry} from '@uz/contract/skills'

import {schema} from '#modules/database/main'
import {asc, eq, inArray, sql} from 'drizzle-orm'

import {scanSkillFolder} from './scan'

const {skillFolders, treeSkills} = schema

type FolderRow = typeof skillFolders.$inferSelect

const byCreation = [
  asc(skillFolders.createdAt),
  asc(sql`${skillFolders}.rowid`),
]

export class AlreadyAddedError extends Error {}

/** A Skill in two folders shows once: the first folder added wins. */
function entriesOf(rows: FolderRow[]): SkillFolderEntry[] {
  const seen = new Set<string>()

  return rows.map(({id, folder, onInNewTrees}) => {
    const {skills, missing} = scanSkillFolder(folder)
    const own = skills.filter(skill => !seen.has(skill.name))

    for (const skill of own) seen.add(skill.name)

    return {id, folder, onInNewTrees, skills: own, missing}
  })
}

export function createSkillFolders(db: Database) {
  function rows() {
    return db
      .select()
      .from(skillFolders)
      .orderBy(...byCreation)
      .all()
  }

  /**
   * Every switched-on Skill when the folder can't be read, since which were its
   * own is unknown.
   */
  function goneNames(folder: string) {
    const {skills, missing} = scanSkillFolder(folder)

    if (!missing) return skills.map(skill => skill.name)

    return db
      .selectDistinct({name: treeSkills.name})
      .from(treeSkills)
      .all()
      .map(row => row.name)
  }

  function entry(id: string) {
    return entriesOf(rows()).find(each => each.id === id) ?? null
  }

  return {
    list: () => entriesOf(rows()),

    /** Each library Skill by name, the first folder's when two hold it. */
    skills(): Skill[] {
      return entriesOf(rows()).flatMap(({skills}) => skills)
    },

    /** A Skill counts only when the folder that wins it is on in new Trees. */
    namesOnInNewTrees(): string[] {
      return entriesOf(rows())
        .filter(({onInNewTrees}) => onInNewTrees)
        .flatMap(({skills}) => skills.map(skill => skill.name))
    },

    add(folder: string, now: Date): SkillFolderEntry {
      const taken = db
        .select({id: skillFolders.id})
        .from(skillFolders)
        .where(eq(skillFolders.folder, folder))
        .get()

      if (taken) {
        throw new AlreadyAddedError(
          'That folder is already in the Skill library.'
        )
      }

      const {id} = db
        .insert(skillFolders)
        .values({folder, onInNewTrees: true, createdAt: now})
        .returning({id: skillFolders.id})
        .get()

      const added = entry(id)

      if (!added) throw new Error('That Skill folder was not saved.')

      return added
    },

    setOnInNewTrees(id: string, on: boolean): SkillFolderEntry | null {
      const row = db
        .update(skillFolders)
        .set({onInNewTrees: on})
        .where(eq(skillFolders.id, id))
        .returning({id: skillFolders.id})
        .get()

      return row ? entry(row.id) : null
    },

    /**
     * Switches its Skills off in every Tree, except those another folder holds.
     * Null for a folder the library doesn't have.
     */
    delete(id: string): {treeIds: string[]} | null {
      const deleted = db
        .delete(skillFolders)
        .where(eq(skillFolders.id, id))
        .returning({folder: skillFolders.folder})
        .get()

      if (!deleted) return null

      const kept = new Set(
        entriesOf(rows()).flatMap(({skills}) => skills.map(({name}) => name))
      )

      const gone = goneNames(deleted.folder).filter(name => !kept.has(name))

      if (gone.length === 0) return {treeIds: []}

      const treeIds = db
        .delete(treeSkills)
        .where(inArray(treeSkills.name, gone))
        .returning({treeId: treeSkills.treeId})
        .all()
        .map(row => row.treeId)

      return {treeIds: [...new Set(treeIds)].toSorted()}
    },
  }
}
