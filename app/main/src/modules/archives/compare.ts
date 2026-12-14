import type {Database} from '#modules/database/main'
import type {ArchivedTree} from './format'
import type {RestorePreview} from '@uz/contract/archives'

import {schema} from '#modules/database/main'
import {eq} from 'drizzle-orm'

const {prompts, replies, trees} = schema

type Reader = Pick<Database, 'select'>

/** Each Prompt and each Reply is a Turn. */
function archivedTurns(tree: ArchivedTree) {
  return new Set([
    ...tree.prompts.map(({id}) => id),
    ...tree.replies.map(({id}) => id),
  ])
}

/** Null when the Tree isn't here. */
function localTurns(db: Reader, treeId: string) {
  const tree = db
    .select({id: trees.id})
    .from(trees)
    .where(eq(trees.id, treeId))
    .get()

  if (!tree) return null

  const ids = [
    ...db
      .select({id: prompts.id})
      .from(prompts)
      .where(eq(prompts.treeId, treeId))
      .all(),
    ...db
      .select({id: replies.id})
      .from(replies)
      .where(eq(replies.treeId, treeId))
      .all(),
  ]

  return new Set(ids.map(({id}) => id))
}

function countMissing(from: Set<string>, other: Set<string>) {
  return [...from].filter(id => !other.has(id)).length
}

/** Which archived Trees are new here, which differ, and which are the same. */
export function compareTrees(db: Reader, archived: ArchivedTree[]) {
  const compared: Pick<RestorePreview, 'added' | 'different' | 'same'> = {
    added: [],
    different: [],
    same: [],
  }

  for (const tree of archived) {
    const theirs = archivedTurns(tree)
    const named = {treeId: tree.id, title: tree.title, turns: theirs.size}
    const ours = localTurns(db, tree.id)

    if (ours === null) {
      compared.added.push(named)
      continue
    }

    const archivedOnly = countMissing(theirs, ours)
    const localOnly = countMissing(ours, theirs)

    if (archivedOnly === 0 && localOnly === 0) {
      compared.same.push(named)
    } else {
      compared.different.push({
        treeId: tree.id,
        title: tree.title,
        archivedOnly,
        localOnly,
      })
    }
  }

  return compared
}
