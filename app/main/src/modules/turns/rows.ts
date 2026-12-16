import type {Database} from '#modules/database/main'
import type {Replacement} from './deletion'
import type {Attachment} from '@uz/contract/attachments'
import type {ReplyRequest} from '@uz/contract/host'
import type {PermissionMode} from '@uz/contract/permissions'
import type {ModelChoice, ProviderId} from '@uz/contract/providers'
import type {TreeTools} from '@uz/contract/tools'
import type {Prompt, Reply} from '@uz/contract/turns'
import type {SQL} from 'drizzle-orm'

import {attachToPrompt, attachmentsOf} from '#modules/attachments/main'
import {schema} from '#modules/database/main'
import {indexPrompt, indexReply} from '#modules/search/main'
import {
  NEW_REPLY,
  ReplyPartSchema,
  RunFailureSchema,
  SubagentsSchema,
  UserEditSchema,
} from '@uz/contract/turns'
import {and, asc, desc, eq, isNotNull, isNull} from 'drizzle-orm'
import {z} from 'zod'

import {cutBelow} from './continuation'
import {removeTurns} from './deletion'

const {compactions, prompts, replies, systemPrompts, trees} = schema

const {compacted: _, ...NEW_REPLY_ROW} = NEW_REPLY

const ContentSchema = z.array(ReplyPartSchema)

const FailureSchema = RunFailureSchema.nullable()

type PromptRow = typeof schema.prompts.$inferSelect

type ReplyRow = typeof schema.replies.$inferSelect

function toPrompt(row: PromptRow, attachments: Attachment[]): Prompt {
  return {
    id: row.id,
    treeId: row.treeId,
    parentReplyId: row.parentReplyId,
    text: row.text,
    attachments,
    userEdit: UserEditSchema.parse(row.userEdit),
    createdAt: row.createdAt.toISOString(),
  }
}

function toReply(row: ReplyRow, compacted: boolean): Reply {
  return {
    id: row.id,
    treeId: row.treeId,
    promptId: row.promptId,
    provider: row.provider,
    model: row.model,
    systemPromptId: row.systemPromptId,
    status: row.status,
    content: ContentSchema.parse(row.content),
    contextSize: row.contextSize,
    contextWindow: row.contextWindow,
    failure: FailureSchema.parse(row.failure ?? null),
    compacted,
    rebuilt: row.rebuilt,
    subagents: SubagentsSchema.parse(row.subagents),
    files: [],
    ...(row.noSnapshot === 'failed' && {filesNotSaved: true}),
    createdAt: row.createdAt.toISOString(),
  }
}

function repliesWhere(db: Database, matches: SQL): Reply[] {
  const compacted = new Set(
    db
      .selectDistinct({replyId: compactions.replyId})
      .from(compactions)
      .innerJoin(replies, eq(replies.id, compactions.replyId))
      .where(matches)
      .all()
      .map(row => row.replyId)
  )

  return db
    .select()
    .from(replies)
    .where(matches)
    .orderBy(asc(replies.createdAt), asc(replies.id))
    .all()
    .map(row => toReply(row, compacted.has(row.id)))
}

export function listTurns(db: Database, treeId: string) {
  const rows = db
    .select()
    .from(prompts)
    .where(eq(prompts.treeId, treeId))
    .orderBy(asc(prompts.createdAt), asc(prompts.id))
    .all()

  const attached = attachmentsOf(
    db,
    rows.map(row => row.id)
  )

  return {
    prompts: rows.map(row => toPrompt(row, attached.get(row.id) ?? [])),
    replies: repliesWhere(db, eq(replies.treeId, treeId)),
  }
}

export function lastModel(db: Database): ModelChoice | null {
  const row = db
    .select({provider: replies.provider, model: replies.model})
    .from(replies)
    .orderBy(desc(replies.createdAt), desc(replies.id))
    .limit(1)
    .get()

  return row ?? null
}

/** The newest one reported on this Provider and Model, in any Tree. */
export function lastContextWindow(
  db: Database,
  {provider, model}: ModelChoice
): number | null {
  const row = db
    .select({contextWindow: replies.contextWindow})
    .from(replies)
    .where(
      and(
        eq(replies.provider, provider),
        eq(replies.model, model),
        isNotNull(replies.contextWindow)
      )
    )
    .orderBy(desc(replies.createdAt), desc(replies.id))
    .limit(1)
    .get()

  return row?.contextWindow ?? null
}

export function savedReply(db: Database, replyId: string): Reply {
  const [reply] = repliesWhere(db, eq(replies.id, replyId))

  if (!reply) throw new Error('That Reply was not saved.')

  return reply
}

interface SessionStart {
  systemPromptId: string
  workingCopyId: string | null
  /** Null for a Reply from before Replies kept it. */
  permissionMode: PermissionMode | null
}

/**
 * What a Provider session started under, as its first Reply ran under it;
 * null when no Reply names the session.
 */
function startedUnder(
  db: Database,
  provider: ProviderId,
  sessionId: string
): SessionStart | null {
  const row = db
    .select({
      systemPromptId: replies.systemPromptId,
      workingCopyId: replies.workingCopyId,
      permissionMode: replies.permissionMode,
    })
    .from(replies)
    .where(
      and(eq(replies.provider, provider), eq(replies.sessionId, sessionId))
    )
    .orderBy(asc(replies.createdAt), asc(replies.id))
    .limit(1)
    .get()

  return row ?? null
}

/**
 * True too when the session started in another Working copy or under another
 * Permission mode: the System prompt sent with it named that folder and mode.
 */
export function systemPromptChanged(
  db: Database,
  provider: ProviderId,
  session: ReplyRequest['session'],
  current: {
    systemPromptId: string
    workingCopyId: string
    permissionMode: PermissionMode
  }
) {
  const started = session && startedUnder(db, provider, session.sessionId)

  return (
    started !== null &&
    (started.systemPromptId !== current.systemPromptId ||
      (started.workingCopyId !== null &&
        started.workingCopyId !== current.workingCopyId) ||
      (started.permissionMode !== null &&
        started.permissionMode !== current.permissionMode))
  )
}

export function treeSystemPrompt(db: Database, treeId: string) {
  const row = db
    .select({id: systemPrompts.id, text: systemPrompts.text})
    .from(trees)
    .innerJoin(systemPrompts, eq(systemPrompts.id, trees.systemPromptId))
    .where(eq(trees.id, treeId))
    .get()

  if (!row) throw new Error('That Tree no longer exists.')

  return row
}

/** Absent with none, as a Reply's request leaves it out. */
export function treeLinkedFolder(db: Database, treeId: string) {
  const folder = db
    .select({folder: trees.linkedFolder})
    .from(trees)
    .where(eq(trees.id, treeId))
    .get()?.folder

  return folder ? {linkedFolder: folder} : {}
}

export function treeTools(db: Database, treeId: string): TreeTools {
  const row = db
    .select({
      webSearch: trees.webSearch,
      subagents: trees.subagents,
      claudeConnectors: trees.claudeConnectors,
      claudeBuiltInSkills: trees.claudeBuiltInSkills,
      chatgptBuiltInSkills: trees.chatgptBuiltInSkills,
      chatgptRemotePlugins: trees.chatgptRemotePlugins,
    })
    .from(trees)
    .where(eq(trees.id, treeId))
    .get()

  if (!row) throw new Error('That Tree no longer exists.')

  return row
}

export function effectivePermissionMode(
  db: Database,
  treeId: string,
  global: PermissionMode
): PermissionMode {
  const row = db
    .select({mode: trees.permissionMode})
    .from(trees)
    .where(eq(trees.id, treeId))
    .get()

  if (!row) throw new Error('That Tree no longer exists.')

  return row.mode ?? global
}

export interface NewExchange {
  treeId: string
  parentReplyId: string | null
  text: string
  attachmentIds: string[]
  provider: ProviderId
  model: string
  systemPromptId: string
  permissionMode: PermissionMode
  now: Date
  replacing: Replacement | null
}

export type Writer = Pick<Database, 'select' | 'insert' | 'update' | 'delete'>

/** A `plan` that throws saves nothing: it runs inside the same transaction. */
export function insertExchange<Planned>(
  db: Database,
  next: NewExchange,
  plan: (tx: Writer, ids: {promptId: string; replyId: string}) => Planned
): {prompt: Prompt; reply: Reply; planned: Planned} {
  const {treeId, parentReplyId, systemPromptId} = next

  return db.transaction(tx => {
    if (next.replacing) removeTurns(tx, next.replacing)

    const root =
      parentReplyId === null &&
      tx
        .select({id: prompts.id})
        .from(prompts)
        .where(and(eq(prompts.treeId, treeId), isNull(prompts.parentReplyId)))
        .get()

    if (root) throw new Error('This Tree already has its first Prompt.')

    const prompt = tx
      .insert(prompts)
      .values({
        treeId,
        parentReplyId,
        text: next.text,
        userEdit: next.replacing?.userEdit ?? [],
        createdAt: next.now,
      })
      .returning()
      .get()

    attachToPrompt(tx, prompt.id, next.attachmentIds)
    indexPrompt(tx, prompt.id)

    const reply = tx
      .insert(replies)
      .values({
        treeId,
        promptId: prompt.id,
        provider: next.provider,
        model: next.model,
        ...NEW_REPLY_ROW,
        systemPromptId,
        permissionMode: next.permissionMode,
        filesFrom: next.replacing?.filesFrom ?? null,
        createdAt: next.now,
      })
      .returning()
      .get()

    return {
      prompt: toPrompt(
        prompt,
        attachmentsOf(tx, [prompt.id]).get(prompt.id) ?? []
      ),
      reply: toReply(reply, false),
      planned: plan(tx, {promptId: prompt.id, replyId: reply.id}),
    }
  })
}

const NO_SESSION = {
  sessionId: null,
  sessionPromptId: null,
  sessionDropFrom: null,
}

/** Where the Reply above drops the failed attempt's Prompt from its session. */
function attemptCut(db: Database, row: ReplyRow) {
  const prompt = db
    .select({id: prompts.id, parentReplyId: prompts.parentReplyId})
    .from(prompts)
    .where(eq(prompts.id, row.promptId))
    .get()

  return prompt ? cutBelow(db, row.treeId, prompt, [row]) : null
}

/**
 * Keeps `sessionPromptId` until the Provider drops it: a Retry that fails first
 * still has to cut there. A Retry on the other Provider leaves the session, and
 * the Reply above cuts the failed attempt when the Thread next goes on from it.
 */
export function resetReply(
  db: Database,
  replyId: string,
  {permissionMode, model}: {permissionMode: PermissionMode; model: ModelChoice}
): void {
  const before = db.select().from(replies).where(eq(replies.id, replyId)).get()

  if (!before) throw new Error('That Reply was not saved.')

  const moved = before.provider !== model.provider
  const cut = moved ? attemptCut(db, before) : null

  db.transaction(tx => {
    tx.update(compactions)
      .set({replyId: null})
      .where(eq(compactions.replyId, replyId))
      .run()

    if (cut) {
      tx.update(replies)
        .set({sessionDropFrom: cut.session.dropFrom})
        .where(eq(replies.id, cut.replyId))
        .run()
    }

    tx.update(replies)
      .set({
        ...NEW_REPLY_ROW,
        ...(moved ? NO_SESSION : {}),
        provider: model.provider,
        model: model.model,
        sessionMessageId: null,
        snapshotCommit: null,
        noSnapshot: null,
        permissionMode,
      })
      .where(eq(replies.id, replyId))
      .run()

    indexReply(tx, replyId)
  })
}
