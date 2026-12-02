import type {Database} from '#modules/database/main'
import type {WorkingCopyRow} from './working-copies'
import type {SQL} from 'drizzle-orm'

import {schema} from '#modules/database/main'
import {and, eq} from 'drizzle-orm'
import {randomBytes} from 'node:crypto'

import {newFolderName} from './folder'
import {heldAfter} from './snapshot-rows'
import {holding} from './working-copies'

const {trees, prompts, replies, workingCopies} = schema

const NOT_LINKED = 'This Tree doesn’t work in a folder.'

type Reader = Pick<Database, 'select'>

export function linkedRow(db: Reader, treeId: string) {
  return (
    db
      .select()
      .from(workingCopies)
      .where(
        and(eq(workingCopies.treeId, treeId), eq(workingCopies.linked, true))
      )
      .get() ?? null
  )
}

export function linkedFolderIn(db: Reader, treeId: string) {
  return (
    db
      .select({folder: trees.linkedFolder, sync: trees.syncFolder})
      .from(trees)
      .where(eq(trees.id, treeId))
      .get() ?? null
  )
}

export function folderOrRefuse(db: Reader, treeId: string) {
  const folder = linkedFolderIn(db, treeId)?.folder ?? null

  if (folder === null) throw new Error(NOT_LINKED)

  return folder
}

function streaming(db: Reader, where: SQL | undefined) {
  return (
    db
      .select({id: replies.id})
      .from(replies)
      .where(and(where, eq(replies.status, 'streaming')))
      .get() !== undefined
  )
}

export function runningIn(db: Reader, row: WorkingCopyRow | null) {
  return row !== null && streaming(db, eq(replies.workingCopyId, row.id))
}

export function writingIn(db: Reader, treeId: string) {
  return streaming(db, eq(replies.treeId, treeId))
}

/**
 * A Thread ends at a leaf, or at a Working copy's head. Any other Reply is
 * an earlier Turn, which the folder never goes back to.
 */
export function endsThread(db: Reader, treeId: string, replyId: string) {
  if (holding(db, treeId, replyId)) return true

  return (
    db
      .select({id: prompts.id})
      .from(prompts)
      .where(eq(prompts.parentReplyId, replyId))
      .get() === undefined
  )
}

export function newCopyFolder(userData: string, treeId: string) {
  return newFolderName(userData, treeId, () => randomBytes(4).toString('hex'))
}

export function replyRow(db: Reader, treeId: string, replyId: string) {
  return (
    db
      .select({
        snapshotCommit: replies.snapshotCommit,
        noSnapshot: replies.noSnapshot,
      })
      .from(replies)
      .where(and(eq(replies.id, replyId), eq(replies.treeId, treeId)))
      .get() ?? null
  )
}

/** What the folder held when its Thread's last Reply finished, if known. */
export function folderHeld(db: Reader, linked: WorkingCopyRow) {
  if (linked.linkSnapshot !== null) return linked.linkSnapshot

  const head = linked.headReplyId
  const row = head === null ? null : replyRow(db, linked.treeId, head)

  return row ? heldAfter(row) : undefined
}
