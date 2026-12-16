import type {Database} from '#modules/database/main'
import type {
  DeletionCut,
  ReplyRequest,
  ReplySession,
  SessionRef,
} from '@uz/contract/host'
import type {ProviderId} from '@uz/contract/providers'
import type {TreeSystemPrompt} from '@uz/contract/system-prompts'
import type {Reply} from '@uz/contract/turns'

import {schema} from '#modules/database/main'
import {positionOf} from '#modules/sessions/main'
import {and, eq, ne} from 'drizzle-orm'

import {compactedAfter, reaching, targetOf} from './reach'

const {prompts, replies, systemPrompts} = schema

const CUT_SHORT = new Set<Reply['status']>(['stopped', 'interrupted'])

type ContinuedSession = Extract<
  ReplySession,
  {type: 'continue' | 'fork' | 'cut'}
>

type ReplyRow = typeof replies.$inferSelect

/** A null session means the Provider has nothing of the Thread. */
export interface Continuation {
  provider: ProviderId
  session: ContinuedSession | null
}

export interface Recovery {
  provider: ProviderId
  model: string
  systemPrompt: TreeSystemPrompt
  text: string
  promptId: string
  parentReplyId: string | null
  session: ReplyRequest['session']
}

function answered(db: Database, replyId: string, except?: string) {
  const prompt = db
    .select({id: prompts.id})
    .from(prompts)
    .where(
      and(
        eq(prompts.parentReplyId, replyId),
        except === undefined ? undefined : ne(prompts.id, except)
      )
    )
    .get()

  return prompt !== undefined
}

function resumed(
  db: Database,
  treeId: string,
  row: ReplyRow,
  except?: string
): ContinuedSession | null {
  if (row.sessionId !== null && row.sessionMessageId !== null) {
    return {
      type: answered(db, row.id, except) ? 'fork' : 'continue',
      sessionId: row.sessionId,
      messageId: row.sessionMessageId,
    }
  }

  if (!CUT_SHORT.has(row.status)) return null

  const prompt = db
    .select({parentReplyId: prompts.parentReplyId})
    .from(prompts)
    .where(eq(prompts.id, row.promptId))
    .get()

  const parentReplyId = prompt?.parentReplyId ?? null

  const before =
    parentReplyId === null
      ? null
      : planned(db, treeId, parentReplyId, row.promptId)

  const session = before?.provider === row.provider ? before.session : null

  return (
    session && keepingPrompt(db, row, session, answered(db, row.id, except))
  )
}

function keepingPrompt(
  db: Database,
  row: ReplyRow,
  session: ContinuedSession,
  forks: boolean
): ContinuedSession {
  const own = ownPrompt(db, row)

  if (own && own.sessionId !== session.sessionId) {
    return {type: forks ? 'fork' : 'continue', ...own}
  }

  if (session.type !== 'fork' && !forks) return session

  return {type: 'fork', ...sessionRef(session), ...own}
}

function sessionRef({sessionId, messageId}: SessionRef) {
  return {sessionId, messageId}
}

/**
 * A Reply that began a fork has its Prompt in a session the Reply above was
 * never in.
 */
function ownPrompt(db: Database, row: ReplyRow): SessionRef | null {
  const {sessionId, sessionPromptId: messageId} = row

  if (sessionId === null || messageId === null) return null

  return positionOf(db, sessionId, messageId) === null
    ? null
    : {sessionId, messageId}
}

function lastKept(row: ReplyRow, session: SessionRef) {
  return row.sessionMessageId === null
    ? (promptIn(session, row) ?? session.messageId)
    : session.messageId
}

function cutBack(
  row: ReplyRow,
  session: SessionRef,
  dropFrom: string
): DeletionCut {
  return {
    type: 'cut',
    ...sessionRef(session),
    keepThrough: lastKept(row, session),
    dropFrom,
  }
}

interface Plan extends Continuation {
  lastKept: string | null
}

function planned(
  db: Database,
  treeId: string,
  replyId: string,
  except?: string
): Plan | null {
  const row = db
    .select()
    .from(replies)
    .where(and(eq(replies.id, replyId), eq(replies.treeId, treeId)))
    .get()

  if (!row) return null

  if (row.status === 'streaming') {
    throw new Error('Wait for this Reply to finish before continuing.')
  }

  const session = resumed(db, treeId, row, except)
  const dropFrom = row.sessionDropFrom

  return {
    provider: row.provider,
    lastKept: session && lastKept(row, session),
    session:
      session?.type === 'continue' && dropFrom !== null
        ? cutBack(row, session, dropFrom)
        : session,
  }
}

/** `except` is the Prompt being run again; it doesn't count as an answer. */
export function continuation(
  db: Database,
  treeId: string,
  replyId: string,
  except?: string
): Continuation | null {
  const plan = planned(db, treeId, replyId, except)

  if (!plan) return null

  const {provider, session} = plan

  return {
    provider,
    session:
      session &&
      reaching(
        db,
        session,
        session.type === 'continue' ? plan.lastKept : targetOf(session)
      ),
  }
}

/** Where a thrown-away copy of the Reply's session holds its whole Thread. */
export function forkAt(db: Database, treeId: string, replyId: string) {
  const plan = planned(db, treeId, replyId)

  if (!plan?.session) return null

  const {provider, session} = plan

  const messageId =
    session.type === 'continue' ? plan.lastKept : targetOf(session)

  if (messageId === null) return null

  return {
    provider,
    fork: {
      sessionId: session.sessionId,
      messageId,
      ...(compactedAfter(db, session.sessionId, messageId)
        ? {servedThrough: messageId}
        : {}),
    },
  }
}

/** `deleted` runs from the top; a Branch below forks a session of its own. */
export function cutBelow(
  db: Database,
  treeId: string,
  prompt: {id: string; parentReplyId: string | null},
  deleted: Pick<ReplyRow, 'sessionId' | 'sessionPromptId'>[]
) {
  if (prompt.parentReplyId === null) return null

  const row = db
    .select()
    .from(replies)
    .where(eq(replies.id, prompt.parentReplyId))
    .get()

  const session = row && resumed(db, treeId, row, prompt.id)

  const dropFrom =
    deleted.find(
      reply =>
        reply.sessionId === session?.sessionId && reply.sessionPromptId !== null
    )?.sessionPromptId ?? null

  if (!row || !session || dropFrom === null) return null

  return {
    replyId: row.id,
    provider: row.provider,
    session: cutBack(row, session, dropFrom),
  }
}

/**
 * A Prompt answering a Reply its Provider never saved skips the rewind, which
 * would drop that Reply's Prompt. `on` is the Provider the Retry runs on, the
 * Reply's own when absent.
 */
export function recovery(
  db: Database,
  treeId: string,
  replyId: string,
  on?: ProviderId
): Recovery | null {
  const row = db
    .select()
    .from(replies)
    .where(and(eq(replies.id, replyId), eq(replies.treeId, treeId)))
    .get()

  if (!row) return null

  if (row.status !== 'failed') {
    throw new Error('Only a Reply that failed can be retried.')
  }

  const prompt = db
    .select()
    .from(prompts)
    .where(eq(prompts.id, row.promptId))
    .get()

  const systemPrompt = db
    .select({text: systemPrompts.text})
    .from(systemPrompts)
    .where(eq(systemPrompts.id, row.systemPromptId))
    .get()

  if (!prompt || !systemPrompt) throw new Error('That Reply was not saved.')

  const continued =
    prompt.parentReplyId === null
      ? null
      : continuation(db, treeId, prompt.parentReplyId, prompt.id)

  if (prompt.parentReplyId !== null && !continued) {
    throw new Error('The Reply this one’s Prompt answers no longer exists.')
  }

  const parent =
    prompt.parentReplyId === null
      ? undefined
      : db
          .select()
          .from(replies)
          .where(eq(replies.id, prompt.parentReplyId))
          .get()

  return {
    provider: row.provider,
    model: row.model,
    systemPrompt: {id: row.systemPromptId, text: systemPrompt.text},
    text: prompt.text,
    promptId: prompt.id,
    parentReplyId: prompt.parentReplyId,
    session:
      continued?.session && continued.provider === (on ?? row.provider)
        ? rewound(continued.session, parent, row)
        : null,
  }
}

function promptIn(session: SessionRef, reply: ReplyRow | undefined) {
  return reply?.sessionId === session.sessionId
    ? (reply.sessionPromptId ?? null)
    : null
}

/**
 * Always name what to keep: Claude resumes a cut that names nothing at the
 * failed attempt.
 */
function rewound(
  session: ContinuedSession,
  parent: ReplyRow | undefined,
  failed: ReplyRow
): ReplySession {
  if (session.type === 'fork' || session.type === 'cut') return session

  const {sessionId, messageId} = session

  if (parent?.sessionMessageId === messageId) {
    return {type: 'rewind', sessionId, messageId}
  }

  const kept = promptIn(session, parent)
  const dropFrom = promptIn(session, failed)

  if (kept === null && dropFrom === null) return session

  return {
    type: 'cut',
    sessionId,
    messageId,
    keepThrough: kept ?? messageId,
    dropFrom,
  }
}
