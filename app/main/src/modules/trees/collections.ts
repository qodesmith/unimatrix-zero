import type {Database} from '#modules/database/main'
import type {Collection} from '@uz/contract/trees'

import {schema} from '#modules/database/main'
import {and, eq, inArray, sql} from 'drizzle-orm'

const {collections, trees} = schema

type CollectionRow = typeof collections.$inferSelect

function toCollection(row: CollectionRow): Collection {
  return {id: row.id, name: row.name, createdAt: row.createdAt.toISOString()}
}

export function createCollections(db: Database) {
  return {
    list(): Collection[] {
      return db
        .select()
        .from(collections)
        .orderBy(sql`${collections.name} collate nocase`, collections.id)
        .all()
        .map(toCollection)
    },

    create(name: string, now: Date): Collection {
      return toCollection(
        db.insert(collections).values({name, createdAt: now}).returning().get()
      )
    },

    rename(id: string, name: string): Collection | null {
      const row = db
        .update(collections)
        .set({name})
        .where(eq(collections.id, id))
        .returning()
        .get()

      return row ? toCollection(row) : null
    },

    /**
     * The ids of the Trees it moved, skipping those gone or already there; a
     * null `collectionId` is the top level. Null, moving nothing, when the
     * Collection is gone.
     */
    moveTrees(ids: string[], collectionId: string | null): string[] | null {
      return db.transaction(tx => {
        const gone =
          collectionId !== null &&
          !tx
            .select({id: collections.id})
            .from(collections)
            .where(eq(collections.id, collectionId))
            .get()

        if (gone) return null

        const moved = new Set(
          tx
            .update(trees)
            .set({collectionId})
            .where(
              and(
                inArray(trees.id, ids),
                sql`${trees.collectionId} is not ${collectionId}`
              )
            )
            .returning({id: trees.id})
            .all()
            .map(row => row.id)
        )

        return [...new Set(ids)].filter(id => moved.has(id))
      })
    },

    /** The ids of the Trees that were in it, or null when it was gone. */
    delete(id: string): string[] | null {
      return db.transaction(tx => {
        const inIt = tx
          .select({id: trees.id})
          .from(trees)
          .where(eq(trees.collectionId, id))
          .all()
          .map(row => row.id)

        const deleted = tx
          .delete(collections)
          .where(eq(collections.id, id))
          .returning({id: collections.id})
          .get()

        return deleted ? inIt : null
      })
    },
  }
}
