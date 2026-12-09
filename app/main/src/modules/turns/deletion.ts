import type {Database} from '#modules/database/main'
import type {PromptRecorded, SessionCutReport} from '@uz/contract/host'
import type {ProviderId} from '@uz/contract/providers'

import {schema} from '#modules/database/main'
import {SubagentSchema} from '@uz/contract/turns'
import {and, asc, eq, inArray, isNull} from 'drizzle-orm'
import {z} from 'zod'

import {continuation, cutBelow, recovery} from './continuation'

const {prompts, replies, sessionFiles} = schema

const SubagentsSchema = z.array(SubagentSchema)

type ReplyRow = typeof replies.$inferSelect

type Writer = Pick<Database, 'update' | 'delete'>

interface SubagentSession {
  provider: ProviderId
  sessionId: string
}

export interface Removal {
  promptIds: string[]
  cut: ReturnType<typeof cutBelow>
  /** A Reply's own session stays: the Replies above it may share it. */
  subagentSessions: SubagentSession[]
}

/**
 * A replacing Reply counts its changes from where the failed one did, and its
 * Prompt keeps the User edit that point holds.
 */
export interface Replacement extends Removal {
  filesFrom: string | null
  userEdit: unknown[]
}

function subagentSessionsOf(rows: ReplyRow[]): SubagentSession[] {
  return rows.flatMap(({provider, subagents}) =>
    SubagentsSchema.parse(subagents).map(({id}) => ({provider, sessionId: id}))
  )
}

export function removeTurns(
  tx: Writer,
  {promptIds, cut, subagentSessions}: Removal
) {
  for (const {provider, sessionId} of subagentSessions) {
    tx.delete(sessionFiles)
      .where(
        and(
          eq(sessionFiles.provider, provider),
          eq(sessionFiles.sessionId, sessionId)
        )
      )
      .run()
  }

  if (cut) {
    tx.update(replies)
      .set({sessionDropFrom: cut.session.dropFrom})
      .where(eq(replies.id, cut.replyId))
      .run()
  }

  tx.delete(prompts).where(inArray(prompts.id, promptIds)).run()
}

function below(db: Database, promptId: string) {
  const promptIds: string[] = []
  const found: ReplyRow[] = []
  let next = [promptId]

  while (next.length > 0) {
    promptIds.push(...next)

    const answers = db
      .select()
      .from(replies)
      .where(inArray(replies.promptId, next))
      .all()

    found.push(...answers)

    next = db
      .select({id: prompts.id})
      .from(prompts)
      .where(
        inArray(
          prompts.parentReplyId,
          answers.map(reply => reply.id)
        )
      )
      .all()
      .map(prompt => prompt.id)
  }

  return {promptIds, replies: found}
}

export function deleteBelow(db: Database, treeId: string, promptId: string) {
  const prompt = db
    .select()
    .from(prompts)
    .where(and(eq(prompts.id, promptId), eq(prompts.treeId, treeId)))
    .get()

  if (!prompt) return null

  const deleted = below(db, promptId)

  if (deleted.replies.some(reply => reply.status === 'streaming')) {
    throw new Error(
      'Wait for the Replies below to finish, or stop them, before deleting.'
    )
  }

  const cut = cutBelow(db, treeId, prompt, deleted.replies)

  db.transaction(tx =>
    removeTurns(tx, {
      promptIds: [promptId],
      cut,
      subagentSessions: subagentSessionsOf(deleted.replies),
    })
  )

  return {
    promptIds: deleted.promptIds,
    replyIds: deleted.replies.map(reply => reply.id),
    cut,
  }
}

/**
 * The failed exchanges a Prompt sent from `parentReplyId` replaces, and the
 * session a Retry of the first would resume.
 */
export function failedToReplace(
  db: Database,
  treeId: string,
  parentReplyId: string | null
) {
  const failed = db
    .select({
      promptId: prompts.id,
      replyId: replies.id,
      filesFrom: replies.filesFrom,
      userEdit: prompts.userEdit,
    })
    .from(prompts)
    .innerJoin(replies, eq(replies.promptId, prompts.id))
    .where(
      and(
        eq(prompts.treeId, treeId),
        parentReplyId === null
          ? isNull(prompts.parentReplyId)
          : eq(prompts.parentReplyId, parentReplyId),
        eq(replies.status, 'failed')
      )
    )
    .orderBy(asc(prompts.createdAt), asc(prompts.id))
    .all()

  const [first] = failed

  if (!first) return null

  const removed = failed.map(row => below(db, row.promptId))
  const removedReplies = removed.flatMap(turns => turns.replies)
  const recovered = recovery(db, treeId, first.replyId)
  const counted = failed.find(row => row.filesFrom !== null)

  return {
    promptIds: removed.flatMap(turns => turns.promptIds),
    replyIds: removedReplies.map(reply => reply.id),
    promptId: first.promptId,
    provider: recovered?.provider ?? null,
    session: recovered?.session ?? null,
    filesFrom: counted?.filesFrom ?? null,
    userEdit: counted?.userEdit ?? [],
    subagentSessions: subagentSessionsOf(removedReplies),
    snapshots: removedReplies.map(({id, snapshotCommit, noSnapshot}) => ({
      id,
      snapshotCommit,
      noSnapshot,
    })),
    cut: cutBelow(
      db,
      treeId,
      {id: first.promptId, parentReplyId},
      removedReplies
    ),
  }
}

export function clearCutOnReport(
  db: Database,
  provider: ProviderId,
  {treeId, replyId, dropFrom}: SessionCutReport
) {
  db.update(replies)
    .set({sessionDropFrom: null})
    .where(
      and(
        eq(replies.id, replyId),
        eq(replies.treeId, treeId),
        eq(replies.provider, provider),
        eq(replies.sessionDropFrom, dropFrom)
      )
    )
    .run()
}

function parentOf(db: Database, treeId: string, replyId: string) {
  const row = db
    .select({promptId: prompts.id, parentReplyId: prompts.parentReplyId})
    .from(replies)
    .innerJoin(prompts, eq(prompts.id, replies.promptId))
    .where(and(eq(replies.id, replyId), eq(replies.treeId, treeId)))
    .get()

  const parentReplyId = row?.parentReplyId ?? null

  return row && parentReplyId !== null ? {...row, parentReplyId} : null
}

function clearCut(db: Database, replyId: string) {
  db.update(replies)
    .set({sessionDropFrom: null})
    .where(eq(replies.id, replyId))
    .run()
}

/**
 * A Prompt recorded in the session right after the Reply it answers means the
 * cut is made. A fork leaves the session as it was, unless it was served only
 * through that Reply: then it, and every later fork, holds nothing after it.
 */
export function clearCutOnPrompt(
  db: Database,
  {treeId, replyId, session}: PromptRecorded
) {
  const prompt = parentOf(db, treeId, replyId)

  if (!prompt) return

  const continued = continuation(
    db,
    treeId,
    prompt.parentReplyId,
    prompt.promptId
  )

  const next = continued?.session

  if (
    next?.sessionId === session.sessionId ||
    (next?.type === 'fork' && next.servedThrough !== undefined)
  ) {
    clearCut(db, prompt.parentReplyId)
  }
}

export function clearCutOnDrop(db: Database, treeId: string, replyId: string) {
  const prompt = parentOf(db, treeId, replyId)

  if (prompt) clearCut(db, prompt.parentReplyId)
}
