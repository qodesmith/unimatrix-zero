import type {Database} from '#modules/database/main'
import type {ArchivedTree} from '@uz/contract/archives'

import {schema} from '#modules/database/main'
import {sessionKey, sessionReferences} from '#modules/sessions/main'
import {and, asc, eq, inArray, or} from 'drizzle-orm'

const {
  attachments,
  collections,
  compactions,
  promptAttachments,
  prompts,
  replies,
  systemPrompts,
  trees,
  workingCopies,
} = schema

/** The database, or a transaction on it. */
type Reader = Pick<Database, 'select' | 'all'>

function iso(at: Date) {
  return at.toISOString()
}

/** A row as the Archive dates it. */
function dated<Row extends {createdAt: Date}>({createdAt, ...row}: Row) {
  return Object.assign(row, {createdAt: iso(createdAt)})
}

function attachmentsOf(db: Reader, promptIds: string[]) {
  const links = db
    .select()
    .from(promptAttachments)
    .where(inArray(promptAttachments.promptId, promptIds))
    .orderBy(asc(promptAttachments.position))
    .all()

  const ids = [...new Set(links.map(({attachmentId}) => attachmentId))]

  const rows = db
    .select()
    .from(attachments)
    .where(inArray(attachments.id, ids))
    .orderBy(asc(attachments.createdAt), asc(attachments.id))
    .all()

  return {
    idsOf: (promptId: string) =>
      links
        .filter(link => link.promptId === promptId)
        .map(({attachmentId}) => attachmentId),
    archived: rows.map(row => ({
      id: row.id,
      sha256: row.sha256,
      name: row.name,
      mediaType: row.mediaType,
      size: row.size,
      shrunk:
        row.shrunkSha256 !== null && row.shrunkMediaType !== null
          ? {
              sha256: row.shrunkSha256,
              mediaType: row.shrunkMediaType,
              size: row.shrunkSize ?? 0,
            }
          : null,
      folderPath: row.folderPath,
      createdAt: iso(row.createdAt),
    })),
  }
}

function repliesOf(db: Reader, treeId: string): ArchivedTree['replies'] {
  return db
    .select()
    .from(replies)
    .where(eq(replies.treeId, treeId))
    .orderBy(asc(replies.createdAt), asc(replies.id))
    .all()
    .map(({treeId: _tree, ...reply}) => dated(reply))
}

function workingCopiesOf(db: Reader, treeId: string) {
  return db
    .select()
    .from(workingCopies)
    .where(eq(workingCopies.treeId, treeId))
    .orderBy(asc(workingCopies.createdAt), asc(workingCopies.id))
    .all()
    .map(({treeId: _tree, ...row}) => dated(row))
}

function sessionsOf(db: Reader, treeId: string) {
  const seen = new Map<string, ArchivedTree['sessions'][number]>()

  for (const {treeId: owner, provider, sessionId} of sessionReferences(db)) {
    if (owner === treeId) {
      seen.set(sessionKey(provider, sessionId), {provider, sessionId})
    }
  }

  return [...seen.values()]
}

function compactionsOf(db: Reader, sessions: ArchivedTree['sessions']) {
  if (sessions.length === 0) return []

  return db
    .select()
    .from(compactions)
    .where(
      or(
        ...sessions.map(({provider, sessionId}) =>
          and(
            eq(compactions.provider, provider),
            eq(compactions.sessionId, sessionId)
          )
        )
      )
    )
    .orderBy(asc(compactions.createdAt), asc(compactions.id))
    .all()
    .map(row => dated(row))
}

function systemPromptsOf(db: Reader, ids: string[]) {
  return db
    .select({id: systemPrompts.id, text: systemPrompts.text})
    .from(systemPrompts)
    .where(inArray(systemPrompts.id, [...new Set(ids)]))
    .orderBy(asc(systemPrompts.id))
    .all()
}

/**
 * Every Turn of the Tree and what continuing it needs, read in one
 * transaction so a Reply finishing meanwhile can't split it. Null when the
 * Tree is gone.
 */
export function treeDocument(
  db: Database,
  treeId: string
): ArchivedTree | null {
  return db.transaction(tx => {
    const tree = tx.select().from(trees).where(eq(trees.id, treeId)).get()

    if (!tree) return null

    const collection =
      tree.collectionId === null
        ? undefined
        : tx
            .select({id: collections.id, name: collections.name})
            .from(collections)
            .where(eq(collections.id, tree.collectionId))
            .get()

    const promptRows = tx
      .select()
      .from(prompts)
      .where(eq(prompts.treeId, treeId))
      .orderBy(asc(prompts.createdAt), asc(prompts.id))
      .all()

    const attached = attachmentsOf(
      tx,
      promptRows.map(({id}) => id)
    )

    const replyRows = repliesOf(tx, treeId)
    const sessions = sessionsOf(tx, treeId)

    return {
      id: tree.id,
      title: tree.title,
      createdAt: iso(tree.createdAt),
      collection: collection ?? null,
      systemPromptId: tree.systemPromptId,
      tools: {
        webSearch: tree.webSearch,
        subagents: tree.subagents,
        claudeConnectors: tree.claudeConnectors,
        claudeBuiltInSkills: tree.claudeBuiltInSkills,
        chatgptBuiltInSkills: tree.chatgptBuiltInSkills,
        chatgptRemotePlugins: tree.chatgptRemotePlugins,
      },
      setupCommand: tree.setupCommand,
      linkedFolder:
        tree.linkedFolder === null
          ? null
          : {path: tree.linkedFolder, sync: tree.syncFolder},
      systemPrompts: systemPromptsOf(tx, [
        tree.systemPromptId,
        ...replyRows.map(({systemPromptId}) => systemPromptId),
      ]),
      prompts: promptRows.map(prompt => ({
        id: prompt.id,
        parentReplyId: prompt.parentReplyId,
        text: prompt.text,
        userEdit: prompt.userEdit,
        attachmentIds: attached.idsOf(prompt.id),
        createdAt: iso(prompt.createdAt),
      })),
      replies: replyRows,
      attachments: attached.archived,
      workingCopies: workingCopiesOf(tx, treeId),
      compactions: compactionsOf(tx, sessions),
      sessions,
    }
  })
}
