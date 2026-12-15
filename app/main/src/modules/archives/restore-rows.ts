import type {Database} from '#modules/database/main'
import type {ArchivedTree} from './format'

import {schema} from '#modules/database/main'
import {indexPrompt, indexReply, indexTitle} from '#modules/search/main'
import {AttachmentMediaTypeSchema} from '@uz/contract/attachments'
import {eq} from 'drizzle-orm'
import {createHash} from 'node:crypto'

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

/** The transaction a Restore writes its rows in. */
export type Writer = Parameters<Parameters<Database['transaction']>[0]>[0]

type WorkingCopyRow = typeof workingCopies.$inferSelect

/** This computer's Linked folder, kept because its Thread is in the Archive. */
export interface KeptLink {
  path: string
  sync: boolean
  row: WorkingCopyRow
}

export interface TreeRowsOptions {
  keptLink: KeptLink | null
  /** A new Working copy folder for a Thread that leaves the Linked folder. */
  copyFolder: () => string
  now: Date
}

function at(iso: string) {
  return new Date(iso)
}

/** The same text is the same row, whatever id the Archive gave it. */
function insertSystemPrompts(tx: Writer, tree: ArchivedTree) {
  const ids = new Map<string, string>()

  for (const {id, text} of tree.systemPrompts) {
    const hash = createHash('sha256').update(text).digest('hex')

    const known = tx
      .select({id: systemPrompts.id})
      .from(systemPrompts)
      .where(eq(systemPrompts.hash, hash))
      .get()

    if (!known) tx.insert(systemPrompts).values({id, hash, text}).run()

    ids.set(id, known?.id ?? id)
  }

  return (id: string) => ids.get(id) ?? id
}

function insertCollection(tx: Writer, tree: ArchivedTree, now: Date) {
  if (!tree.collection) return

  tx.insert(collections)
    .values({...tree.collection, createdAt: now})
    .onConflictDoNothing()
    .run()
}

function insertAttachments(tx: Writer, tree: ArchivedTree) {
  for (const attachment of tree.attachments) {
    tx.insert(attachments)
      .values({
        id: attachment.id,
        sha256: attachment.sha256,
        name: attachment.name,
        mediaType: AttachmentMediaTypeSchema.parse(attachment.mediaType),
        size: attachment.size,
        shrunkSha256: attachment.shrunk?.sha256 ?? null,
        shrunkMediaType: attachment.shrunk?.mediaType ?? null,
        shrunkSize: attachment.shrunk?.size ?? null,
        folderPath: attachment.folderPath,
        createdAt: at(attachment.createdAt),
      })
      .onConflictDoNothing()
      .run()
  }
}

/** A Prompt goes in after the Reply it follows, its Reply after it. */
function insertTurns(
  tx: Writer,
  tree: ArchivedTree,
  localSystemPromptId: (id: string) => string
) {
  const replyOf = new Map(tree.replies.map(reply => [reply.promptId, reply]))
  let below: (string | null)[] = [null]

  while (below.length > 0) {
    const parents = new Set(below)
    below = []

    for (const prompt of tree.prompts) {
      if (!parents.has(prompt.parentReplyId)) continue

      tx.insert(prompts)
        .values({
          id: prompt.id,
          treeId: tree.id,
          parentReplyId: prompt.parentReplyId,
          text: prompt.text,
          userEdit: prompt.userEdit,
          createdAt: at(prompt.createdAt),
        })
        .run()

      if (prompt.attachmentIds.length > 0) {
        tx.insert(promptAttachments)
          .values(
            prompt.attachmentIds.map((attachmentId, position) => ({
              promptId: prompt.id,
              attachmentId,
              position,
            }))
          )
          .run()
      }

      indexPrompt(tx, prompt.id)

      const reply = replyOf.get(prompt.id)

      if (!reply) continue

      tx.insert(replies)
        .values({
          ...reply,
          treeId: tree.id,
          status: reply.status === 'streaming' ? 'interrupted' : reply.status,
          systemPromptId: localSystemPromptId(reply.systemPromptId),
          createdAt: at(reply.createdAt),
        })
        .run()

      indexReply(tx, reply.id)
      below.push(reply.id)
    }
  }
}

/**
 * Working copy folders aren't archived, so each is filled from its Snapshot
 * when its Thread next runs. A Linked folder stays only as `keptLink`.
 */
function workingCopyRows(
  tree: ArchivedTree,
  {keptLink, copyFolder}: TreeRowsOptions
) {
  const keptHead = keptLink?.row.headReplyId

  const archived = tree.workingCopies.flatMap(row => {
    if (row.id === keptLink?.row.id || row.headReplyId === keptHead) return []

    if (row.linked && row.headReplyId === null) return []

    const leaving = row.linked
      ? {folder: copyFolder(), linked: false, missingUnknown: true}
      : {}

    return [
      {
        ...row,
        ...leaving,
        treeId: tree.id,
        filled: false,
        createdAt: at(row.createdAt),
      },
    ]
  })

  if (!keptLink) return archived

  return [
    ...archived,
    {...keptLink.row, linkSnapshot: null, handEdits: null, filled: true},
  ]
}

/**
 * Every row of an archived Tree under its own ids. The Tree must not be here:
 * "Use archived" deletes this computer's copy first.
 */
export function insertTree(
  tx: Writer,
  tree: ArchivedTree,
  options: TreeRowsOptions
) {
  insertCollection(tx, tree, options.now)
  const localSystemPromptId = insertSystemPrompts(tx, tree)
  insertAttachments(tx, tree)

  tx.insert(trees)
    .values({
      id: tree.id,
      title: tree.title,
      collectionId: tree.collection?.id ?? null,
      systemPromptId: localSystemPromptId(tree.systemPromptId),
      ...tree.tools,
      setupCommand: tree.setupCommand,
      permissionMode: tree.permissionMode,
      approvalGrants: tree.grants,
      linkedFolder: options.keptLink?.path ?? null,
      syncFolder: options.keptLink?.sync ?? false,
      createdAt: at(tree.createdAt),
    })
    .run()

  indexTitle(tx, tree.id)
  insertTurns(tx, tree, localSystemPromptId)

  const rows = workingCopyRows(tree, options)

  if (rows.length > 0) tx.insert(workingCopies).values(rows).run()

  for (const compaction of tree.compactions) {
    tx.insert(compactions)
      .values({...compaction, createdAt: at(compaction.createdAt)})
      .onConflictDoNothing()
      .run()
  }

  if (tree.ownSkills.length > 0) {
    tx.insert(treeOwnSkills)
      .values(tree.ownSkills.map(skill => ({...skill, treeId: tree.id})))
      .run()
  }
}
