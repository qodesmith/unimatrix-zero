import type {Database} from '#modules/database/main'
import type {ReplyStatus} from '@uz/contract/turns'

import {schema} from '#modules/database/main'
import {ReplyPartSchema} from '@uz/contract/turns'
import {and, asc, eq} from 'drizzle-orm'
import {z} from 'zod'

const {attachments, promptAttachments, prompts, replies, searchDocs, trees} =
  schema

export type Writer = Pick<Database, 'select' | 'insert' | 'update' | 'delete'>

const ContentSchema = z.array(ReplyPartSchema)

/** A failed Reply shows only its Failed chip, so its text is not searched. */
const SEARCHED_STATUSES = new Set<ReplyStatus>([
  'complete',
  'stopped',
  'interrupted',
])

/** Call in the transaction that saves the Prompt and its attachments. */
export function indexPrompt(tx: Writer, promptId: string) {
  const prompt = tx
    .select({treeId: prompts.treeId, text: prompts.text})
    .from(prompts)
    .where(eq(prompts.id, promptId))
    .get()

  if (!prompt) return

  const names = tx
    .select({name: attachments.name})
    .from(promptAttachments)
    .innerJoin(attachments, eq(attachments.id, promptAttachments.attachmentId))
    .where(eq(promptAttachments.promptId, promptId))
    .orderBy(asc(promptAttachments.position))
    .all()
    .map(row => row.name)
    .join('\n')

  tx.insert(searchDocs)
    .values({
      treeId: prompt.treeId,
      kind: 'prompt',
      promptId,
      body: prompt.text,
      names,
    })
    .onConflictDoUpdate({
      target: searchDocs.promptId,
      set: {body: prompt.text, names},
    })
    .run()
}

/**
 * Indexes the Reply's visible text once it has finished, and takes a Reply
 * that failed or streams again out of the index.
 */
export function indexReply(tx: Writer, replyId: string) {
  const reply = tx
    .select({
      treeId: replies.treeId,
      status: replies.status,
      content: replies.content,
    })
    .from(replies)
    .where(eq(replies.id, replyId))
    .get()

  if (!reply || !SEARCHED_STATUSES.has(reply.status)) {
    tx.delete(searchDocs).where(eq(searchDocs.replyId, replyId)).run()

    return
  }

  const body = ContentSchema.parse(reply.content)
    .flatMap(part => (part.type === 'text' ? [part.text] : []))
    .join('\n\n')

  tx.insert(searchDocs)
    .values({treeId: reply.treeId, kind: 'reply', replyId, body})
    .onConflictDoUpdate({target: searchDocs.replyId, set: {body}})
    .run()
}

export function indexTitle(tx: Writer, treeId: string) {
  const title = tx
    .select({title: trees.title})
    .from(trees)
    .where(eq(trees.id, treeId))
    .get()?.title

  const isTitle = and(
    eq(searchDocs.treeId, treeId),
    eq(searchDocs.kind, 'title')
  )

  if (!title) {
    tx.delete(searchDocs).where(isTitle).run()

    return
  }

  const updated = tx
    .update(searchDocs)
    .set({body: title})
    .where(isTitle)
    .returning({rowid: searchDocs.rowid})
    .get()

  if (!updated) {
    tx.insert(searchDocs).values({treeId, kind: 'title', body: title}).run()
  }
}
