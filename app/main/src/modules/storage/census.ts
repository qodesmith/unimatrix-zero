import type {Database} from '#modules/database/main'
import type {TurnIds} from '#modules/tree-files/main'
import type {Column} from 'drizzle-orm'

import {schema} from '#modules/database/main'
import {
  sessionKey,
  sessionReferences,
  sessionSizes,
} from '#modules/sessions/main'
import {and, eq, inArray, sql} from 'drizzle-orm'

const {attachments, promptAttachments, prompts, replies} = schema

/** UTF-8 bytes, as SQLite keeps text. */
function bytesOf(column: Column) {
  return sql`coalesce(length(CAST(${column} AS BLOB)), 0)`
}

export function treeTurns(db: Database, treeIds: string[]) {
  return {
    prompts: db
      .select({
        id: prompts.id,
        parentReplyId: prompts.parentReplyId,
        bytes:
          sql`${bytesOf(prompts.text)} + ${bytesOf(prompts.userEdit)}`.mapWith(
            Number
          ),
      })
      .from(prompts)
      .where(inArray(prompts.treeId, treeIds))
      .all(),
    replies: db
      .select({
        id: replies.id,
        promptId: replies.promptId,
        bytes:
          sql`${bytesOf(replies.content)} + ${bytesOf(replies.subagents)} + ${bytesOf(replies.failure)}`.mapWith(
            Number
          ),
      })
      .from(replies)
      .where(inArray(replies.treeId, treeIds))
      .all(),
  }
}

export type TreeTurns = ReturnType<typeof treeTurns>

export function wholeTree(turns: TreeTurns): TurnIds {
  return {
    promptIds: new Set(turns.prompts.map(({id}) => id)),
    replyIds: new Set(turns.replies.map(({id}) => id)),
  }
}

/** The Prompt and every Turn below it. */
export function belowPrompt(turns: TreeTurns, promptId: string): TurnIds {
  const answers = Map.groupBy(turns.replies, reply => reply.promptId)
  const below = Map.groupBy(turns.prompts, prompt => prompt.parentReplyId)
  const promptIds = new Set<string>()
  const replyIds = new Set<string>()
  const next = [promptId]

  for (let id = next.pop(); id !== undefined; id = next.pop()) {
    promptIds.add(id)

    for (const reply of answers.get(id) ?? []) {
      replyIds.add(reply.id)
      next.push(...(below.get(reply.id) ?? []).map(prompt => prompt.id))
    }
  }

  return {promptIds, replyIds}
}

export function turnBytesOf(turns: TreeTurns, {promptIds, replyIds}: TurnIds) {
  const rows = [
    ...turns.prompts.filter(({id}) => promptIds.has(id)),
    ...turns.replies.filter(({id}) => replyIds.has(id)),
  ]

  return rows.reduce((sum, {bytes}) => sum + bytes, 0)
}

/** What every figure reads across Trees, read once for a whole overview. */
export function takeCensus(db: Database) {
  return {
    references: sessionReferences(db),
    sessionBytes: sessionSizes(db),
    links: db
      .select({
        promptId: promptAttachments.promptId,
        sha256: attachments.sha256,
        size: attachments.size,
        shrunkSha256: attachments.shrunkSha256,
        shrunkSize: attachments.shrunkSize,
      })
      .from(promptAttachments)
      .innerJoin(
        attachments,
        eq(attachments.id, promptAttachments.attachmentId)
      )
      .all(),
  }
}

export type Census = ReturnType<typeof takeCensus>

/** Sessions a Reply outside also references stay after a delete. */
export function sessionBytesOf(
  {references, sessionBytes}: Census,
  owner: TurnIds
) {
  const inside = new Set<string>()
  const outside = new Set<string>()

  for (const {replyId, provider, sessionId} of references) {
    const key = sessionKey(provider, sessionId)

    if (owner.replyIds.has(replyId)) inside.add(key)
    else outside.add(key)
  }

  return [...inside]
    .filter(key => !outside.has(key))
    .reduce((sum, key) => sum + (sessionBytes.get(key) ?? 0), 0)
}

function owned(sizes: Map<string, number>, outside: Set<string | null>) {
  return [...sizes].filter(([sha256]) => !outside.has(sha256))
}

/**
 * Files only the owner's Prompts carry, each once however many names it has;
 * a shrunk copy counts as its attachment.
 */
export function ownedAttachments({links}: Census, owner: TurnIds) {
  const originals = new Map<string, number>()
  const shrunk = new Map<string, number>()

  const outside = {
    originals: new Set<string | null>(),
    shrunk: new Set<string | null>(),
  }

  for (const link of links) {
    if (owner.promptIds.has(link.promptId)) {
      if (link.sha256 !== null) originals.set(link.sha256, link.size)

      if (link.shrunkSha256 !== null) {
        shrunk.set(link.shrunkSha256, link.shrunkSize ?? 0)
      }
    } else {
      outside.originals.add(link.sha256)
      outside.shrunk.add(link.shrunkSha256)
    }
  }

  const ownedOriginals = owned(originals, outside.originals)
  const files = [...ownedOriginals, ...owned(shrunk, outside.shrunk)]

  return {
    bytes: files.reduce((sum, [, size]) => sum + size, 0),
    sha256s: ownedOriginals.map(([sha256]) => sha256),
  }
}

export function attachmentIdsOf(db: Database, treeIds: string[]) {
  return db
    .selectDistinct({id: promptAttachments.attachmentId})
    .from(promptAttachments)
    .innerJoin(prompts, eq(prompts.id, promptAttachments.promptId))
    .where(inArray(prompts.treeId, treeIds))
    .all()
    .map(({id}) => id)
}

/**
 * A failed Reply's Prompt goes back to its Input as a draft, attachments and
 * all.
 */
export function draftAttachmentIdsOf(db: Database, promptId: string) {
  return db
    .selectDistinct({id: promptAttachments.attachmentId})
    .from(promptAttachments)
    .innerJoin(replies, eq(replies.promptId, promptAttachments.promptId))
    .where(
      and(
        eq(promptAttachments.promptId, promptId),
        eq(replies.status, 'failed')
      )
    )
    .all()
    .map(({id}) => id)
}
