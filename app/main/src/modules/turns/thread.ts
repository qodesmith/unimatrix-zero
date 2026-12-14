import type {Database} from '#modules/database/main'
import type {HostChangedFile, Thread} from '@uz/contract/host'
import type {Model, ModelChoice, ProviderId} from '@uz/contract/providers'
import type {ChangedFile} from '@uz/contract/turns'

import {hostAttachments, treeLinksOf} from '#modules/attachments/main'
import {schema} from '#modules/database/main'
import {replyLabel} from '@uz/contract/host'
import {concreteId, modelName} from '@uz/contract/providers'
import {
  ReplyPartSchema,
  SubagentsSchema,
  UserEditSchema,
} from '@uz/contract/turns'
import {and, eq} from 'drizzle-orm'
import {z} from 'zod'

const {prompts, replies} = schema

const ContentSchema = z.array(ReplyPartSchema)

export type ListedModels = (provider: ProviderId) => Model[]

export interface WalkedThread {
  thread: Thread
  promptIds: string[]
  subagentIds: string[]
}

/** What the AI is told of a Prompt's User edit: absent with none. */
export function hostUserEdit(files: ChangedFile[]): {
  userEdit?: HostChangedFile[]
} {
  return files.length > 0
    ? {userEdit: files.map(({path, change}) => ({path, change}))}
    : {}
}

function labelFor({provider, model}: ModelChoice, listed: ListedModels) {
  return replyLabel(modelName(listed(provider), model))
}

/** This Provider's Subagents on the Thread to `replyId`, nested ones too. */
export function subagentIdsTo(
  db: Database,
  treeId: string,
  replyId: string,
  provider: ProviderId
) {
  const subagentIds: string[] = []
  let next: string | null = replyId

  while (next !== null) {
    const row = db
      .select({
        provider: replies.provider,
        subagents: replies.subagents,
        parentReplyId: prompts.parentReplyId,
      })
      .from(replies)
      .innerJoin(prompts, eq(prompts.id, replies.promptId))
      .where(and(eq(replies.id, next), eq(replies.treeId, treeId)))
      .get()

    if (!row) break

    if (row.provider === provider) {
      subagentIds.unshift(
        ...SubagentsSchema.parse(row.subagents).map(subagent => subagent.id)
      )
    }

    next = row.parentReplyId
  }

  return subagentIds
}

export function threadTo(
  db: Database,
  treeId: string,
  replyId: string | null,
  to: ModelChoice,
  listed: ListedModels
): WalkedThread {
  const thread: Thread = []
  const promptIds: string[] = []
  const subagentIds: string[] = []
  const continuing = concreteId(listed(to.provider), to.model)
  let next = replyId

  while (next !== null) {
    const row = db
      .select({
        provider: replies.provider,
        model: replies.model,
        content: replies.content,
        subagents: replies.subagents,
        promptId: prompts.id,
        prompt: prompts.text,
        userEdit: prompts.userEdit,
        parentReplyId: prompts.parentReplyId,
      })
      .from(replies)
      .innerJoin(prompts, eq(prompts.id, replies.promptId))
      .where(and(eq(replies.id, next), eq(replies.treeId, treeId)))
      .get()

    if (!row) break

    const {provider, model} = row

    const own =
      provider === to.provider &&
      concreteId(listed(provider), model) === continuing

    const subagents = SubagentsSchema.parse(row.subagents)

    if (provider === to.provider) {
      subagentIds.unshift(...subagents.map(subagent => subagent.id))
    }

    thread.unshift({
      prompt: row.prompt,
      attachments: [],
      ...hostUserEdit(UserEditSchema.parse(row.userEdit)),
      reply: ContentSchema.parse(row.content),
      // A nested Subagent's result reached its parent Subagent, not the AI.
      subagents: subagents
        .filter(({parentId}) => parentId === null)
        .map(({toolCallId, task, result}) => ({toolCallId, task, result})),
      label: own ? null : labelFor({provider, model}, listed),
    })
    promptIds.unshift(row.promptId)
    next = row.parentReplyId
  }

  return {thread, promptIds, subagentIds}
}

export interface AttachmentDirs {
  store: string
  links: string
}

interface Sending {
  provider: ProviderId
  promptId: string
  treeId: string
  attachmentDirs: AttachmentDirs
}

/**
 * One plan over the whole Thread and the new Prompt: a hand-over gets the new
 * Provider's rules, and Claude's media budget counts every earlier Prompt.
 */
export function withAttachments(
  db: Pick<Database, 'select'>,
  {thread, promptIds, subagentIds}: WalkedThread,
  {provider, promptId, treeId, attachmentDirs: {store, links}}: Sending
) {
  const treeLinks = treeLinksOf(links, treeId)

  const planned = hostAttachments(db, {store, treeLinks}, provider, [
    ...promptIds,
    promptId,
  ])

  return {
    thread: thread.map((exchange, at) => ({
      ...exchange,
      attachments: planned[at] ?? [],
    })),
    subagentIds,
    attachments: planned.at(-1) ?? [],
    attachmentFolders: {own: treeLinks, all: links},
  }
}
