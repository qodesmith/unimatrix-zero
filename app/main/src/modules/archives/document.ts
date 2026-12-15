import type {ReadOnlyDatabase} from '#modules/database/main'
import type {ArchivedTree} from './format'

import {schema} from '#modules/database/main'
import {sessionReferences} from '#modules/sessions/main'
import {ApprovalGrantSchema} from '@uz/contract/permissions'
import {and, asc, eq, inArray, or} from 'drizzle-orm'
import {z} from 'zod'

import {uniqueSessions} from './sessions'

const {
  attachments,
  collections,
  compactions,
  promptAttachments,
  prompts,
  replies,
  systemPrompts,
  treeOwnSkills,
  trees,
  workingCopies,
} = schema

function iso(at: Date) {
  return at.toISOString()
}

function dated<Row extends {createdAt: Date}>({createdAt, ...row}: Row) {
  return Object.assign(row, {createdAt: iso(createdAt)})
}

function attachmentsOf(db: ReadOnlyDatabase, promptIds: string[]) {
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

function repliesOf(
  db: ReadOnlyDatabase,
  treeId: string
): ArchivedTree['replies'] {
  return db
    .select()
    .from(replies)
    .where(eq(replies.treeId, treeId))
    .orderBy(asc(replies.createdAt), asc(replies.id))
    .all()
    .map(({treeId: _tree, ...reply}) => dated(reply))
}

function workingCopiesOf(db: ReadOnlyDatabase, treeId: string) {
  return db
    .select()
    .from(workingCopies)
    .where(eq(workingCopies.treeId, treeId))
    .orderBy(asc(workingCopies.createdAt), asc(workingCopies.id))
    .all()
    .map(({treeId: _tree, ...row}) => dated(row))
}

function sessionsOf(db: ReadOnlyDatabase, treeId: string) {
  return uniqueSessions(
    sessionReferences(db, treeId).map(({provider, sessionId}) => ({
      provider,
      sessionId,
    }))
  )
}

function compactionsOf(
  db: ReadOnlyDatabase,
  sessions: ArchivedTree['sessions']
) {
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

function ownSkillsOf(db: ReadOnlyDatabase, treeId: string) {
  return db
    .select({
      path: treeOwnSkills.path,
      name: treeOwnSkills.name,
      namespace: treeOwnSkills.namespace,
      on: treeOwnSkills.on,
    })
    .from(treeOwnSkills)
    .where(eq(treeOwnSkills.treeId, treeId))
    .orderBy(asc(treeOwnSkills.path))
    .all()
}

function systemPromptsOf(db: ReadOnlyDatabase, ids: string[]) {
  return db
    .select({id: systemPrompts.id, text: systemPrompts.text})
    .from(systemPrompts)
    .where(inArray(systemPrompts.id, [...new Set(ids)]))
    .orderBy(asc(systemPrompts.id))
    .all()
}

/**
 * Every Turn of the Tree and what continuing it needs. Read it through one
 * read view (`openReadView`) so a Reply finishing meanwhile can't split it.
 * Null when the Tree is gone.
 */
export function treeDocument(
  db: ReadOnlyDatabase,
  treeId: string
): ArchivedTree | null {
  const tree = db.select().from(trees).where(eq(trees.id, treeId)).get()

  if (!tree) return null

  const collection =
    tree.collectionId === null
      ? undefined
      : db
          .select({id: collections.id, name: collections.name})
          .from(collections)
          .where(eq(collections.id, tree.collectionId))
          .get()

  const promptRows = db
    .select()
    .from(prompts)
    .where(eq(prompts.treeId, treeId))
    .orderBy(asc(prompts.createdAt), asc(prompts.id))
    .all()

  const attached = attachmentsOf(
    db,
    promptRows.map(({id}) => id)
  )

  const replyRows = repliesOf(db, treeId)
  const sessions = sessionsOf(db, treeId)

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
    permissionMode: tree.permissionMode,
    grants: z.array(ApprovalGrantSchema).parse(tree.approvalGrants),
    linkedFolder:
      tree.linkedFolder === null
        ? null
        : {path: tree.linkedFolder, sync: tree.syncFolder},
    systemPrompts: systemPromptsOf(db, [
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
    workingCopies: workingCopiesOf(db, treeId),
    compactions: compactionsOf(db, sessions),
    sessions,
    ownSkills: ownSkillsOf(db, treeId),
  }
}
