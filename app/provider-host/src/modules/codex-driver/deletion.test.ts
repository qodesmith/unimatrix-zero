import type {AppServer} from './app-server'
import type {Method, Notification, ParamsOf, ResponseOf} from './wire'
import type {ReplyRequest, StartReplyEvent} from '@uz/contract/host'

import {createApprovals} from '#modules/approvals/main'
import {RequestRefused} from '#modules/failures/main'
import {heldIdle} from '#modules/test-idle/main'
import {fakeStore} from '#modules/test-store/main'
import {DEFAULT_TREE_TOOLS} from '@uz/contract/tools'
import os from 'node:os'
import {expect, it} from 'vitest'

import {deleteThreads} from './deletion'
import {createCodexReplies} from './streaming'

/**
 * Refuses as Codex 0.163.0 does: a thread goes only once no fork points into
 * it.
 */
function fakeCodex({
  threads,
  forks,
  failing = new Map<string, string>(),
}: {
  threads: string[]
  forks: Record<string, string>
  failing?: Map<string, string>
}) {
  const stored = new Set(threads)
  const asked: string[] = []

  const server: Pick<AppServer, 'request'> = {
    async request<M extends Method>(method: M, params: ParamsOf<M>) {
      if (method !== 'thread/delete') throw new Error(`Unexpected ${method}`)

      const {threadId} = params as ParamsOf<'thread/delete'>
      asked.push(threadId)
      const failure = failing.get(threadId)

      if (failure) throw new RequestRefused(failure, undefined)

      if (!stored.has(threadId)) {
        throw new RequestRefused(`thread not found: ${threadId}`, undefined)
      }

      const forked = Object.entries(forks).some(
        ([fork, parent]) => parent === threadId && stored.has(fork)
      )

      if (forked) {
        throw new RequestRefused(
          `cannot delete thread ${threadId}: forked history still references it`,
          undefined
        )
      }

      stored.delete(threadId)

      return {} as ResponseOf<M>
    },
  }

  return {server, asked, stored}
}

it('deletes each thread, retrying one a fork still references once the others are gone, until a round deletes nothing, and tries a thread Codex refuses for any other reason once', async () => {
  const codex = fakeCodex({
    threads: ['grandparent', 'parent', 'fork', 'locked', 'kept', 'kept-fork'],
    forks: {parent: 'grandparent', fork: 'parent', 'kept-fork': 'kept'},
    failing: new Map([['locked', 'database is locked']]),
  })

  await deleteThreads(codex.server, [
    'grandparent',
    'parent',
    'fork',
    'gone',
    'locked',
    'kept',
  ])

  expect(codex.asked).toEqual([
    'grandparent',
    'parent',
    'fork',
    'gone',
    'locked',
    'kept',
    'grandparent',
    'parent',
    'kept',
    'grandparent',
    'kept',
    'kept',
  ])
  expect([...codex.stored]).toEqual(['locked', 'kept', 'kept-fork'])
})

const REPLYING = 'replying-thread'

const vendorProgram = {program: null, configDir: os.tmpdir()}

const request: ReplyRequest = {
  treeId: '01a16096-00ad-7d3b-8205-6b76ddc26ce0',
  replyId: '01a16096-00ae-7d3b-8205-6b76ddc26ce0',
  model: 'gpt-6.1-sol',
  systemPrompt: '',
  prompt: {text: 'Hi', attachments: [], messageId: crypto.randomUUID()},
  vendorProgram,
  workingCopy: os.tmpdir(),
  session: null,
  thread: [],
  subagentIds: [],
  compactionSettings: {auto: true, threshold: null},
  systemPromptChanged: false,
  tools: DEFAULT_TREE_TOOLS,
  permissionMode: 'full-access',
  hiddenFolders: [],
  treesFolder: '/trees',
  workingCopiesFolder: '/working-copies',
  attachmentFolders: {own: '/tree-attachments/own', all: '/tree-attachments'},
  mcpServers: [],
  skills: [],
  skillRoots: [],
  grants: [],
}

const opened = {
  thread: {id: REPLYING, path: null, forkedFromId: null},
  model: 'gpt-6.1-sol',
}

const ANSWERS = new Map(
  Object.entries({
    'skills/list': {data: []},
    'thread/start': opened,
    'thread/resume': opened,
    'turn/start': {turn: {id: 'turn'}},
  } satisfies {[M in Method]?: ResponseOf<M>})
)

/** Each app-server answers a Reply's turn only by exiting. */
function fakeAppServers() {
  const deleted: string[] = []
  const exits: (() => void)[] = []
  const resumed = Promise.withResolvers<void>()
  let resuming = false

  async function open(): Promise<AppServer> {
    const exited = Promise.withResolvers<void>()
    const listeners = new Set<(notification: Notification) => void>()
    let hasExited = false

    function exit() {
      hasExited = true
      exited.resolve()
    }

    exits.push(exit)

    return {
      async request<M extends Method>(method: M, params: ParamsOf<M>) {
        if (method === 'thread/delete') {
          deleted.push((params as ParamsOf<'thread/delete'>).threadId)
        }

        if (method === 'thread/resume') {
          resuming = true
          await resumed.promise
        }

        return (ANSWERS.get(method) ?? {}) as ResponseOf<M>
      },
      listen(listener) {
        listeners.add(listener)

        return () => listeners.delete(listener)
      },
      takeApprovals: () => () => undefined,
      respond: () => undefined,
      exited: exited.promise,
      get hasExited() {
        return hasExited
      },
      async close() {
        exit()
      },
    }
  }

  return {
    open,
    deleted,
    resuming: () => resuming,
    resume: () => resumed.resolve(),
    exit: () => {
      for (const exit of exits) exit()
    },
  }
}

function repliesOn(codex: ReturnType<typeof fakeAppServers>) {
  return createCodexReplies({
    store: fakeStore().client,
    open: codex.open,
    whenIdle: heldIdle().whenIdle,
    approvals: createApprovals(),
    probeSandbox: async () => ({available: true}),
    platform: 'darwin',
  })
}

function replying(replies: ReturnType<typeof repliesOn>, asked: ReplyRequest) {
  const events: StartReplyEvent[] = []

  const replied = (async () => {
    for await (const event of replies.startReply(asked)) events.push(event)
  })()

  return {events, replied}
}

it('leaves alone the thread a Reply is resuming, and deletes it once the Reply has ended', async () => {
  const codex = fakeAppServers()
  const replies = repliesOn(codex)

  const {replied} = replying(replies, {
    ...request,
    session: {type: 'continue', sessionId: REPLYING, messageId: 'turn'},
  })

  await expect.poll(codex.resuming).toBe(true)
  await replies.deleteSessions({sessionIds: [REPLYING], vendorProgram})
  codex.resume()
  codex.exit()
  await replied
  await replies.deleteSessions({sessionIds: [REPLYING], vendorProgram})

  expect(codex.deleted).toEqual([REPLYING])
})

it('leaves alone the thread a Reply is running on, and deletes it once the Reply has ended', async () => {
  const codex = fakeAppServers()
  const replies = repliesOn(codex)
  const {events, replied} = replying(replies, request)

  await expect
    .poll(() => events.some(event => event.type === 'PROMPT_RECORDED'))
    .toBe(true)

  await replies.deleteSessions({
    sessionIds: [REPLYING, 'unused'],
    vendorProgram,
  })

  codex.exit()
  await replied
  await replies.deleteSessions({sessionIds: [REPLYING], vendorProgram})

  expect(codex.deleted).toEqual(['unused', REPLYING])
})
