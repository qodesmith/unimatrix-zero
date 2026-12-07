import type {Database} from '#modules/database/main'
import type {SkillFolderEntry} from '@uz/contract/skills'

import {schema} from '#modules/database/main'
import {asc, eq, sql} from 'drizzle-orm'

import {scanSkillFolder} from './scan'

const {skillFolders, treeSkills} = schema

type FolderRow = typeof skillFolders.$inferSelect

const byCreation = [
  asc(skillFolders.createdAt),
  asc(sql`${skillFolders}.rowid`),
]

export class AlreadyAddedError extends Error {}

function entryOf({id, folder, onInNewTrees}: FolderRow): SkillFolderEntry {
  return {id, folder, onInNewTrees, ...scanSkillFolder(folder)}
}

export function createSkillFolders(db: Database) {
  function rows() {
    return db
      .select()
      .from(skillFolders)
      .orderBy(...byCreation)
      .all()
  }

  function row(id: string) {
    return db.select().from(skillFolders).where(eq(skillFolders.id, id)).get()
  }

  function entry(id: string) {
    const found = row(id)

    return found ? entryOf(found) : null
  }

  return {
    list: () => rows().map(entryOf),

    /** Oldest first. */
    scanned: () =>
      rows().map(each => ({entry: entryOf(each), createdAt: each.createdAt})),

    folderOf: (id: string) => row(id)?.folder ?? null,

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
      const updated = db
        .update(skillFolders)
        .set({onInNewTrees: on})
        .where(eq(skillFolders.id, id))
        .returning({id: skillFolders.id})
        .get()

      return updated ? entry(updated.id) : null
    },

    /**
     * Its switches go with it, so its Skills go off in every Tree. Null for a
     * folder the library doesn't have.
     */
    delete(id: string): {treeIds: string[]} | null {
      return db.transaction(tx => {
        const treeIds = tx
          .selectDistinct({treeId: treeSkills.treeId})
          .from(treeSkills)
          .where(eq(treeSkills.skillFolderId, id))
          .all()
          .map(each => each.treeId)

        const deleted = tx
          .delete(skillFolders)
          .where(eq(skillFolders.id, id))
          .returning({id: skillFolders.id})
          .get()

        return deleted ? {treeIds: treeIds.toSorted()} : null
      })
    },
  }
}
