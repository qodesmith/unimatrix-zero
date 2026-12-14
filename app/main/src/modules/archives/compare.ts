import type {Database} from '#modules/database/main'
import type {ArchivedTree} from './format'
import type {RestorePreview} from '@uz/contract/archives'

import {schema} from '#modules/database/main'
import {eq} from 'drizzle-orm'

const {prompts, replies, trees} = schema

type Reader = Pick<Database, 'select'>

interface Turn {
  promptId: string
  replyId: string | null
}

/** A Turn is the same on both sides when its Prompt has the same Reply. */
function keysOf(turns: Turn[]) {
  return new Set(turns.map(({promptId, replyId}) => `${promptId}/${replyId}`))
}

function archivedTurns(tree: ArchivedTree): Turn[] {
  const replyOf = new Map(tree.replies.map(({id, promptId}) => [promptId, id]))

  return tree.prompts.map(({id}) => ({
    promptId: id,
    replyId: replyOf.get(id) ?? null,
  }))
}

/** Null when the Tree isn't here. */
function localTurns(db: Reader, treeId: string): Turn[] | null {
  const tree = db
    .select({id: trees.id})
    .from(trees)
    .where(eq(trees.id, treeId))
    .get()

  if (!tree) return null

  return db
    .select({promptId: prompts.id, replyId: replies.id})
    .from(prompts)
    .leftJoin(replies, eq(replies.promptId, prompts.id))
    .where(eq(prompts.treeId, treeId))
    .all()
}

function countMissing(from: Set<string>, other: Set<string>) {
  return [...from].filter(key => !other.has(key)).length
}

export type Comparison = Pick<RestorePreview, 'added' | 'different' | 'same'>

/** Which archived Trees are new here, which differ, and which are the same. */
export function compareTrees(db: Reader, archived: ArchivedTree[]) {
  const compared: Comparison = {added: [], different: [], same: []}

  for (const tree of archived) {
    const named = {treeId: tree.id, title: tree.title}
    const mine = localTurns(db, tree.id)

    if (mine === null) {
      compared.added.push({...named, turns: tree.prompts.length})
      continue
    }

    const theirs = keysOf(archivedTurns(tree))
    const ours = keysOf(mine)
    const archivedOnly = countMissing(theirs, ours)
    const localOnly = countMissing(ours, theirs)

    if (archivedOnly === 0 && localOnly === 0) {
      compared.same.push({...named, turns: tree.prompts.length})
    } else {
      compared.different.push({...named, archivedOnly, localOnly})
    }
  }

  return compared
}
