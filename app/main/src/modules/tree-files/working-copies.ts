import type {Database} from '#modules/database/main'

import {schema} from '#modules/database/main'
import {and, eq, inArray, isNotNull, isNull, ne, sql} from 'drizzle-orm'
import {randomBytes} from 'node:crypto'

import {newFolderName} from './folder'
import {heldAfter} from './snapshot-rows'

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

/** A Reply runs there from when it is saved until it finishes. */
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
  /** Replies the Prompt replaces, or the one a Retry runs again. */
  replaced: string[]
  /** The Snapshots of the Replies a Prompt replaces, read before they go. */
  replacedSnapshots?: Pick<
    typeof replies.$inferSelect,
    'id' | 'snapshotCommit' | 'noSnapshot'
  >[]
}

/** A Thread goes on in the Working copy that holds the Reply it answers. */
function reused(db: Reader, {treeId, parentReplyId, replaced}: Claim) {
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

/** A Linked folder no Thread is in yet: the Tree had no Reply when linked. */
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

/**
 * A Reply beside the first Reply in the Linked folder starts from the folder
 * as it was linked, as that Reply did. One whose Prompt has a User edit counts
 * from it, which no other Branch holds.
 */
function countFromSibling(tx: Writer, {treeId, replyId, parentReplyId}: Claim) {
  const sibling = tx
    .select({filesFrom: replies.filesFrom})
    .from(replies)
    .innerJoin(prompts, eq(prompts.id, replies.promptId))
    .where(
      and(
        eq(replies.treeId, treeId),
        ne(replies.id, replyId),
        isNotNull(replies.filesFrom),
        sql`json_array_length(${prompts.userEdit}) = 0`,
        parentReplyId === null
          ? isNull(prompts.parentReplyId)
          : eq(prompts.parentReplyId, parentReplyId)
      )
    )
    .get()

  if (!sibling) return

  tx.update(replies)
    .set({filesFrom: sibling.filesFrom})
    .where(and(eq(replies.id, replyId), isNull(replies.filesFrom)))
    .run()
}

/**
 * What the Working copy held before the user could change it by hand: the
 * Reply a Thread goes on from, or what a failed Reply it replaces left. A
 * Reply replacing a failed one counts its changes from where that one did.
 */
export type AfterReply =
  | {replacing: false; replyId: string}
  | {replacing: true; held: string | null}

/**
 * Records which Working copy the Reply runs in, making the row of a new one.
 * A Tree's first is its own folder in `trees/`, or its Linked folder.
 */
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
 * The folder holds the head Reply's files and whatever the user did to them
 * since. A Linked folder no Reply ran in yet holds the user's own, and a
 * Retry's own failed writes can't be told from the user's.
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

/** Non-null while the Reply is the Linked folder's head. */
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

/** The rows of Working copies whose last Reply is gone, now removed. */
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
