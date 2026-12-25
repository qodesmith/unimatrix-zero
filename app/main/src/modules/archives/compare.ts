import type {Database} from '#modules/database/main'
import type {ArchivedTree} from './format'
import type {KeptLink} from './restore-rows'
import type {RestorePreview} from '@uz/contract/archives'

import {schema} from '#modules/database/main'
import {and, eq} from 'drizzle-orm'

const {prompts, replies, trees, workingCopies} = schema

type Reader = Pick<Database, 'select'>

export type Missing = NonNullable<
  RestorePreview['different'][number]['missing']
>

function archivedTurns(tree: ArchivedTree) {
  return new Set([
    ...tree.prompts.map(({id}) => id),
    ...tree.replies.map(({id}) => id),
  ])
}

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

export function keptLinkOf(db: Reader, tree: ArchivedTree): KeptLink | null {
  const local = db.select().from(trees).where(eq(trees.id, tree.id)).get()

  if (!local?.linkedFolder) return null

  const row = db
    .select()
    .from(workingCopies)
    .where(
      and(eq(workingCopies.treeId, tree.id), eq(workingCopies.linked, true))
    )
    .get()

  const head = row?.headReplyId ?? null
  const survives = tree.replies.some(reply => reply.id === head)

  return row && survives
    ? {path: local.linkedFolder, sync: local.syncFolder, row}
    : null
}

function countMissing(from: Set<string>, other: Set<string>) {
  return [...from].filter(id => !other.has(id)).length
}

/**
 * A Tree whose files or Attachments the Archive can bring back is never the
 * same, even when its Turns are.
 */
export function compareTrees(
  db: Reader,
  archived: ArchivedTree[],
  lacking: ReadonlyMap<string, Missing>
) {
  const compared: Pick<RestorePreview, 'added' | 'different' | 'same'> = {
    added: [],
    different: [],
    same: [],
  }

  for (const tree of archived) {
    const theirs = archivedTurns(tree)
    const treeTurns = {treeId: tree.id, title: tree.title, turns: theirs.size}
    const ours = localTurns(db, tree.id)

    if (ours === null) {
      compared.added.push(treeTurns)
      continue
    }

    const archivedOnly = countMissing(theirs, ours)
    const localOnly = countMissing(ours, theirs)

    const sameTurns = archivedOnly === 0 && localOnly === 0
    const missing = sameTurns ? (lacking.get(tree.id) ?? null) : null

    if (sameTurns && missing === null) {
      compared.same.push(treeTurns)
    } else {
      compared.different.push({
        treeId: tree.id,
        title: tree.title,
        archivedOnly,
        localOnly,
        keepsLinkedFolder: keptLinkOf(db, tree) !== null,
        missing,
      })
    }
  }

  return compared
}
