import type {Database} from '#modules/database/main'

import {schema} from '#modules/database/main'
import {and, desc, eq, inArray, isNotNull, isNull, ne, sql} from 'drizzle-orm'
import {randomBytes} from 'node:crypto'

import {newFolderName} from './folder'
import {heldAfter, snapshotToFill} from './snapshot-rows'

const {workingCopies, prompts, replies, trees} = schema

export type WorkingCopyRow = typeof workingCopies.$inferSelect

type Reader = Pick<Database, 'select'>

export type Writer = Pick<Database, 'select' | 'insert' | 'update' | 'delete'>

export function holding(db: Reader, treeId: string, replyId: string) {
  return (
    db
      .select()
      .from(workingCopies)
      .where(
        and(
          eq(workingCopies.treeId, treeId),
          eq(workingCopies.headReplyId, replyId)
        )
      )
      .get() ?? null
  )
}

export function newestReply(db: Reader, treeId: string) {
  return (
    db
      .select({id: replies.id})
      .from(replies)
      .where(eq(replies.treeId, treeId))
      .orderBy(desc(replies.createdAt), desc(replies.id))
      .limit(1)
      .get()?.id ?? null
  )
}

function workingCopyOfReply(db: Database, replyId: string) {
  const row = db
    .select({id: replies.workingCopyId})
    .from(replies)
    .where(eq(replies.id, replyId))
    .get()

  return row?.id ?? null
}

export function sourceOf(db: Database, replyId: string | null) {
  const id = replyId === null ? null : workingCopyOfReply(db, replyId)

  if (id === null) return null

  return db.select().from(workingCopies).where(eq(workingCopies.id, id)).get()
}

export function replyRunningIn(db: Database, workingCopyId: string) {
  return (
    db
      .select({id: replies.id})
      .from(replies)
      .where(
        and(
          eq(replies.workingCopyId, workingCopyId),
          eq(replies.status, 'streaming')
        )
      )
      .get() !== undefined
  )
}

export interface Claim {
  treeId: string
  replyId: string
  parentReplyId: string | null
  replaced: string[]
  /** The Snapshots of the Replies a Prompt replaces, read before they go. */
  replacedSnapshots?: Pick<
    typeof replies.$inferSelect,
    'id' | 'snapshotCommit' | 'noSnapshot'
  >[]
}

function reused(
  db: Reader,
  {
    treeId,
    parentReplyId,
    replaced,
  }: Pick<Claim, 'treeId' | 'parentReplyId' | 'replaced'>
) {
  const heads = [
    ...replaced,
    ...(parentReplyId === null ? [] : [parentReplyId]),
  ]

  if (heads.length === 0) return null

  const found = db
    .select()
    .from(workingCopies)
    .where(
      and(
        eq(workingCopies.treeId, treeId),
        inArray(workingCopies.headReplyId, heads)
      )
    )
    .all()

  return (
    heads.flatMap(head => found.filter(row => row.headReplyId === head))[0] ??
    null
  )
}

function hasWorkingCopy(db: Reader, treeId: string) {
  return (
    db
      .select({id: workingCopies.id})
      .from(workingCopies)
      .where(eq(workingCopies.treeId, treeId))
      .get() !== undefined
  )
}

function linkedAwaiting(db: Reader, treeId: string) {
  return (
    db
      .select()
      .from(workingCopies)
      .where(
        and(
          eq(workingCopies.treeId, treeId),
          eq(workingCopies.linked, true),
          isNull(workingCopies.headReplyId)
        )
      )
      .get() ?? null
  )
}

function countFromLinkSnapshot(
  tx: Writer,
  row: WorkingCopyRow,
  replyId: string
) {
  if (row.linkSnapshot === null) return

  tx.update(replies)
    .set({filesFrom: row.linkSnapshot})
    .where(eq(replies.id, replyId))
    .run()

  tx.update(workingCopies)
    .set({linkSnapshot: null})
    .where(eq(workingCopies.id, row.id))
    .run()
}

/** A claim read before its Reply is saved, when a send has no id yet. */
export type PlannedClaim = Omit<Claim, 'replyId' | 'replacedSnapshots'> & {
  replyId: string | null
}

/**
 * A Reply beside the first Reply in the Linked folder starts from the folder
 * as it was linked, unless its Prompt has a User edit.
 */
function siblingFilesFrom(
  db: Reader,
  {treeId, replyId, parentReplyId}: PlannedClaim
) {
  return (
    db
      .select({filesFrom: replies.filesFrom})
      .from(replies)
      .innerJoin(prompts, eq(prompts.id, replies.promptId))
      .where(
        and(
          eq(replies.treeId, treeId),
          replyId === null ? undefined : ne(replies.id, replyId),
          isNotNull(replies.filesFrom),
          sql`json_array_length(${prompts.userEdit}) = 0`,
          parentReplyId === null
            ? isNull(prompts.parentReplyId)
            : eq(prompts.parentReplyId, parentReplyId)
        )
      )
      .get()?.filesFrom ?? null
  )
}

function countFromSibling(tx: Writer, claim: Claim) {
  const filesFrom = siblingFilesFrom(tx, claim)

  if (filesFrom === null) return

  tx.update(replies)
    .set({filesFrom})
    .where(and(eq(replies.id, claim.replyId), isNull(replies.filesFrom)))
    .run()
}

function ownFilesFrom(db: Reader, replyId: string | null) {
  if (replyId === null) return null

  return (
    db
      .select({filesFrom: replies.filesFrom})
      .from(replies)
      .where(eq(replies.id, replyId))
      .get()?.filesFrom ?? null
  )
}

/**
 * The Snapshot a claim checks out into a folder of the app's it fills, in the
 * order `claimWorkingCopy` and the fill pick it; undefined when the claim
 * fills no folder.
 */
export function snapshotToCheckOut(
  db: Database,
  claim: PlannedClaim
): string | null | undefined {
  const found =
    reused(db, claim) ??
    (claim.parentReplyId === null ? linkedAwaiting(db, claim.treeId) : null)

  if (found?.filled || found?.linked) return undefined

  return (
    found?.handEdits ??
    found?.linkSnapshot ??
    ownFilesFrom(db, claim.replyId) ??
    (found ? null : siblingFilesFrom(db, claim)) ??
    (claim.parentReplyId === null
      ? null
      : snapshotToFill(db, claim.treeId, claim.parentReplyId).commit)
  )
}

/**
 * What the Working copy held before the user could change it by hand: the
 * Reply a Thread goes on from, or what a failed Reply it replaces left.
 */
export type AfterReply =
  | {replacing: false; replyId: string}
  | {replacing: true; held: string | null}

export function claimWorkingCopy(tx: Writer, userData: string, claim: Claim) {
  const {treeId, replyId, parentReplyId} = claim

  const found =
    reused(tx, claim) ??
    (parentReplyId === null ? linkedAwaiting(tx, treeId) : null)

  const first = !found && parentReplyId === null && !hasWorkingCopy(tx, treeId)

  if (!found) countFromSibling(tx, claim)

  const row =
    found ??
    tx
      .insert(workingCopies)
      .values({
        treeId,
        filled: first,
        folder: first
          ? `trees/${treeId}`
          : newFolderName(
              userData,
              treeId,
              // Short, so `claude`'s project folder name for it is never cut.
              () => randomBytes(4).toString('hex')
            ),
      })
      .returning()
      .get()

  countFromLinkSnapshot(tx, row, replyId)

  tx.update(workingCopies)
    .set({headReplyId: replyId})
    .where(eq(workingCopies.id, row.id))
    .run()

  tx.update(replies)
    .set({workingCopyId: row.id})
    .where(eq(replies.id, replyId))
    .run()

  return {
    row: {...row, headReplyId: replyId, linkSnapshot: null},
    afterReply: afterReplyIn(found, claim),
  }
}

/**
 * Null where hand edits can't be told apart: a Linked folder no Reply ran in
 * yet holds the user's own files, and a Retry's failed writes look like theirs.
 */
function afterReplyIn(
  found: WorkingCopyRow | null,
  {parentReplyId, replacedSnapshots = []}: Claim
): AfterReply | null {
  if (!found?.headReplyId || found.linkSnapshot !== null) return null

  const head = found.headReplyId

  if (head === parentReplyId) return {replacing: false, replyId: head}

  const failed = replacedSnapshots.find(row => row.id === head)
  const held = failed && heldAfter(failed)

  return held === undefined ? null : {replacing: true, held}
}

export function saveFilled(
  db: Database,
  id: string,
  notes: Pick<
    WorkingCopyRow,
    'missingFiles' | 'missingUnknown' | 'olderSnapshot' | 'setupFailure'
  >
) {
  db.update(workingCopies)
    .set({...notes, filled: true, handEdits: null})
    .where(eq(workingCopies.id, id))
    .run()
}

export function linkedHead(db: Reader, treeId: string, replyId: string) {
  const row = holding(db, treeId, replyId)

  return row?.linked ? {linkSnapshot: row.linkSnapshot} : null
}

export function linkedFolderOf(db: Database, treeId: string) {
  return (
    db
      .select({folder: trees.linkedFolder})
      .from(trees)
      .where(eq(trees.id, treeId))
      .get()?.folder ?? null
  )
}

export function setupCommandOf(db: Database, treeId: string) {
  return (
    db
      .select({command: trees.setupCommand})
      .from(trees)
      .where(eq(trees.id, treeId))
      .get()?.command ?? null
  )
}

export function removeHeadless(tx: Writer, treeId: string) {
  const rows = tx
    .select({
      id: workingCopies.id,
      folder: workingCopies.folder,
      linked: workingCopies.linked,
      headReplyId: workingCopies.headReplyId,
    })
    .from(workingCopies)
    .where(
      and(
        eq(workingCopies.treeId, treeId),
        isNotNull(workingCopies.headReplyId)
      )
    )
    .all()

  const existing = new Set(
    tx
      .select({id: replies.id})
      .from(replies)
      .where(eq(replies.treeId, treeId))
      .all()
      .map(reply => reply.id)
  )

  const gone = rows.filter(row => !existing.has(row.headReplyId ?? ''))

  if (gone.length > 0) {
    tx.delete(workingCopies)
      .where(
        inArray(
          workingCopies.id,
          gone.map(row => row.id)
        )
      )
      .run()
  }

  return gone
}
