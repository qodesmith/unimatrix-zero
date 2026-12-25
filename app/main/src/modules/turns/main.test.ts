import type {Database} from '#modules/database/main'
import type {FinishedReply, ReplyHosts} from './main'
import type {AppEvent} from '@uz/contract/events'
import type {HostCommand} from '@uz/contract/host'
import type {ApprovalAction, PermissionMode} from '@uz/contract/permissions'
import type {Model, ProviderId} from '@uz/contract/providers'
import type {CompactionSettings} from '@uz/contract/settings'
import type {ApprovalAnswer, ReplyEvent} from '@uz/contract/turns'

import {createAttachments} from '#modules/attachments/main'
import {openDatabase, schema} from '#modules/database/main'
import {createSearch} from '#modules/search/main'
import {createSessions} from '#modules/sessions/main'
import {createTrees} from '#modules/trees/main'
import {NO_SEARCH_FILTERS} from '@uz/contract/search'
import {DEFAULT_TREE_TOOLS} from '@uz/contract/tools'
import {eq} from 'drizzle-orm'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {createTurns, PARTIAL_SAVE_MS} from './main'

const migrationsFolder = path.resolve(import.meta.dirname, '../../../drizzle')

const vendorProgram = {program: null, configDir: '/claude'}

const createdAt = new Date('2026-10-19T12:00:00.000Z')

const picked = {provider: 'claude', model: 'fake'} as const

const HAIKU = {provider: 'claude', model: 'claude-haiku-5-5'} as const

let db: Database
let published: AppEvent[]
let whenPublished: (event: AppEvent) => void
let finished: FinishedReply[]
let hostCommands: HostCommand[]
let hostsSentTo: ProviderId[]
let permissionMode: PermissionMode
let sentPromptIds: Map<string, string>
let hostReady: boolean
let claudeSignedOut: boolean
let claudeWontStart: boolean
let chatgptConnected: boolean
let compactionSettings: CompactionSettings
let clock: Date
let hostReachable: boolean
let folderMade: boolean
let workingCopyId: string | null
let folderFilled: Promise<void> | null
let listedModels: Record<ProviderId, Model[]>
let turns: ReturnType<typeof createTurns>
let treeId: string
let attachmentsDir: string
let treeAttachmentsDir: string

const hosts: ReplyHosts = {
  ready: provider => hostReady && (provider === 'claude' || chatgptConnected),
  signedOut: provider => provider === 'claude' && claudeSignedOut,
  wontStart: provider => provider === 'claude' && claudeWontStart,
  send: (provider, command) => {
    if (!hostReachable) throw new Error('The claude host is not running.')

    hostCommands.push(command)
    hostsSentTo.push(provider)

    if (command.type === 'reply.start') {
      const {replyId, prompt} = command.request
      sentPromptIds.set(replyId, prompt.messageId)
    }
  },
}

function launch() {
  return createTurns({
    db,
    publish: event => {
      published.push(event)
      whenPublished(event)
    },
    hosts,
    vendorProgramFor: () => vendorProgram,
    workingCopyFor: ({treeId: id, replyId}, tx = db) => {
      if (!folderMade) throw new Error('ENOSPC: no space left on device')

      const copyId = workingCopyId ?? id

      const notes = {
        folder: `/trees/${id}`,
        branches: {
          first: `/trees/${id}`,
          others: `/working-copies/${id}`,
        },
        missing: [],
        missingUnknown: false,
        olderSnapshot: false,
        setupFailure: null,
        linkedFolder: null,
        instructions: [],
      }

      tx.update(schema.replies)
        .set({workingCopyId: copyId})
        .where(eq(schema.replies.id, replyId))
        .run()

      return {
        id: copyId,
        folder: `/trees/${id}`,
        ready: folderFilled
          ? folderFilled.then(() => ({notes, userEdit: []}))
          : {notes, userEdit: []},
      }
    },
    onRepliesDeleted: () => undefined,
    compactionSettingsFor: () => compactionSettings,
    permissionMode: () => permissionMode,
    platform: 'darwin',
    sandboxFolders: {
      hiddenFolders: ['/providers', '/tree-stores'],
      treesFolder: '/trees',
      workingCopiesFolder: '/working-copies',
    },
    listedModels: provider => listedModels[provider],
    attachmentDirs: {store: attachmentsDir, links: treeAttachmentsDir},
    now: () => clock,
    onTurnsChanged: () => undefined,
    onReplyFinished: reply => finished.push(reply),
    toolLibrariesFor: () => ({skills: [], skillRoots: [], mcpServers: []}),
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  db = openDatabase({file: ':memory:', migrationsFolder})
  published = []
  whenPublished = () => undefined
  finished = []
  hostCommands = []
  hostsSentTo = []
  permissionMode = 'full-access'
  sentPromptIds = new Map()
  hostReady = true
  claudeSignedOut = false
  claudeWontStart = false
  chatgptConnected = false
  compactionSettings = {auto: true, threshold: null}
  clock = createdAt
  hostReachable = true
  folderMade = true
  workingCopyId = null
  folderFilled = null
  listedModels = {claude: [], chatgpt: []}
  attachmentsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-turns-'))
  treeAttachmentsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-turns-'))
  turns = launch()
  treeId = createTrees(db).create(createdAt, '', DEFAULT_TREE_TOOLS).id
})

afterEach(() => {
  vi.useRealTimers()
  fs.rmSync(attachmentsDir, {recursive: true, force: true})
  fs.rmSync(treeAttachmentsDir, {recursive: true, force: true})
})

function sendPrompt(parentReplyId: string | null, text = 'Hi') {
  const sent = turns.sendPrompt({model: picked, treeId, parentReplyId, text})

  if (!sent) throw new Error('The Reply it answers is gone')

  hostCommands = []
  published = []

  return sent.reply.id
}

type Without<T> = T extends unknown ? Omit<T, 'treeId' | 'replyId'> : never

function fromHost(replyId: string, event: Without<ReplyEvent>) {
  turns.hostEvent('claude', {...event, treeId, replyId})
}

function record(replyId: string) {
  turns.hostRecorded('claude', {
    type: 'REPLY_RECORDED',
    treeId,
    replyId,
    model: 'claude-haiku-5-5',
    session: {sessionId: 's1', messageId: 'm1'},
  })
}

function recordPrompt(replyId: string, messageId: string, sessionId = 's1') {
  turns.hostPromptRecorded('claude', {
    type: 'PROMPT_RECORDED',
    treeId,
    replyId,
    session: {sessionId, messageId},
  })
}

function storePrompt(replyId: string, sessionId = 's1') {
  const messageId = sentPromptIds.get(replyId)

  if (!messageId) throw new Error('The Prompt was not sent')

  turns.hostSessionAppended('claude', sessionId, [messageId])

  return messageId
}

function finish(replyId: string) {
  fromHost(replyId, {type: 'RUN_FINISHED', status: 'complete'})
}

function savedRoot() {
  const replyId = sendPrompt(null)
  record(replyId)
  finish(replyId)

  return replyId
}

function quitAfterRetryStored() {
  const retried = sendPrompt(savedRoot(), 'And then?')
  recordPrompt(retried, 'p-first-attempt')
  fail(retried)
  turns.retry(treeId, retried)
  const stored = storePrompt(retried)
  turns.quitting()
  turns = launch()

  return {retried, stored}
}

function stopUnrecorded(replyId: string) {
  fromHost(replyId, {type: 'RUN_FINISHED', status: 'stopped'})
}

function fail(replyId: string) {
  fromHost(replyId, {
    type: 'RUN_FINISHED',
    status: 'failed',
    failure: {code: 'host-crashed', message: 'Claude stopped unexpectedly.'},
  })
}

function saved(replyId: string) {
  const reply = turns.list(treeId).replies.find(one => one.id === replyId)

  if (!reply) throw new Error('The Reply was not saved')

  return reply
}

function sessionsStarted() {
  return hostCommands.flatMap(command =>
    command.type === 'reply.start' ? [command.request.session] : []
  )
}

function inAnotherTree() {
  const sent = turns.sendPrompt({
    model: picked,
    treeId: createTrees(db).create(createdAt, '', DEFAULT_TREE_TOOLS).id,
    parentReplyId: null,
    text: 'Elsewhere',
  })

  if (!sent) throw new Error('The root Prompt was refused')

  const {treeId: otherTreeId, id: replyId} = sent.reply
  turns.hostRecorded('claude', {
    type: 'REPLY_RECORDED',
    treeId: otherTreeId,
    replyId,
    model: 'claude-haiku-5-5',
    session: {sessionId: 's-other', messageId: 'm-other'},
  })
  turns.hostEvent('claude', {
    type: 'RUN_FINISHED',
    treeId: otherTreeId,
    replyId,
    status: 'failed',
    failure: {code: 'host-crashed', message: 'Claude stopped unexpectedly.'},
  })
  hostCommands = []

  return sent
}

describe('sending the root Prompt', () => {
  it('saves the Prompt and a streaming Reply on the picked Model, and asks the host for it', () => {
    const opus = {provider: 'claude', model: 'claude-opus-5'} as const

    const sent = turns.sendPrompt({
      model: opus,
      treeId,
      parentReplyId: null,
      text: 'Hello',
    })

    if (!sent) throw new Error('Nothing was sent')

    expect(sent.prompt).toMatchObject({treeId, parentReplyId: null})
    expect(sent.reply).toMatchObject({
      promptId: sent.prompt.id,
      provider: 'claude',
      model: 'claude-opus-5',
      status: 'streaming',
      content: [],
    })
    expect(hostCommands).toEqual([
      {
        type: 'reply.start',
        request: {
          treeId,
          replyId: sent.reply.id,
          model: 'claude-opus-5',
          systemPrompt: expect.stringContaining(`/trees/${treeId}`),
          prompt: {
            text: 'Hello',
            attachments: [],
            messageId: expect.any(String),
          },
          vendorProgram,
          workingCopy: `/trees/${treeId}`,
          session: null,
          thread: [],
          subagentIds: [],
          compactionSettings: {auto: true, threshold: null},
          systemPromptChanged: false,
          tools: DEFAULT_TREE_TOOLS,
          mcpServers: [],
          skills: [],
          skillRoots: [],
          permissionMode: 'full-access',
          hiddenFolders: ['/providers', '/tree-stores', attachmentsDir],
          treesFolder: '/trees',
          workingCopiesFolder: '/working-copies',
          attachmentFolders: {
            own: path.join(treeAttachmentsDir, treeId),
            all: treeAttachmentsDir,
          },
          grants: [],
        },
      },
    ])
    expect(turns.list(treeId)).toEqual({
      prompts: [sent.prompt],
      replies: [sent.reply],
    })
  })

  it('starts a new Tree from the Model of the newest Reply in any Tree, and says so when a Prompt is sent', () => {
    expect(turns.lastModel()).toBeNull()

    sendPrompt(null, 'Older')
    clock = new Date(createdAt.getTime() + 1000)
    const opus = {provider: 'claude', model: 'claude-opus-5'} as const

    turns.sendPrompt({
      model: opus,
      treeId: createTrees(db).create(clock, '', DEFAULT_TREE_TOOLS).id,
      parentReplyId: null,
      text: 'Hi',
    })

    expect(published).toContainEqual({type: 'LAST_MODEL_CHANGED', model: opus})
    expect(turns.lastModel()).toEqual(opus)
  })

  it('is refused when no Provider is ready, and nothing is saved', () => {
    hostReady = false

    expect(() =>
      turns.sendPrompt({model: picked, treeId, parentReplyId: null, text: 'Hi'})
    ).toThrow('Connect a Provider to send a Prompt.')
    expect(turns.list(treeId)).toEqual({prompts: [], replies: []})
  })

  it('is refused while its Provider is signed out, saying how to free it, and nothing is saved', () => {
    claudeSignedOut = true

    expect(() =>
      turns.sendPrompt({model: picked, treeId, parentReplyId: null, text: 'Hi'})
    ).toThrow('Sign in to Claude again to send.')
    expect(turns.list(treeId)).toEqual({prompts: [], replies: []})
  })

  it('is refused while its Provider’s program won’t start, saying how to fix it, and nothing is saved', () => {
    claudeWontStart = true

    expect(() =>
      turns.sendPrompt({model: picked, treeId, parentReplyId: null, text: 'Hi'})
    ).toThrow('Download Claude again to send.')
    expect(turns.list(treeId)).toEqual({prompts: [], replies: []})
  })

  it('fails the Reply when the host can’t be reached', () => {
    hostReachable = false

    const sent = turns.sendPrompt({
      model: picked,
      treeId,
      parentReplyId: null,
      text: 'Hi',
    })

    expect(sent?.reply).toMatchObject({
      status: 'failed',
      failure: {code: 'host-unreachable'},
    })
    expect(saved(sent?.reply.id ?? '').status).toBe('failed')
    expect(
      published.find(event => event.type === 'RUN_FINISHED')
    ).toMatchObject({
      type: 'RUN_FINISHED',
      status: 'failed',
      failure: {code: 'host-unreachable'},
    })
    expect(turns.streaming()).toEqual([])
  })

  it('is refused once the Tree has one', () => {
    sendPrompt(null)

    expect(() =>
      turns.sendPrompt({
        model: picked,
        treeId,
        parentReplyId: null,
        text: 'Again',
      })
    ).toThrow('This Tree already has its first Prompt.')
    expect(hostCommands).toEqual([])
  })

  it('is refused when the Tree’s folder can’t be made, and nothing is saved', () => {
    folderMade = false

    expect(() =>
      turns.sendPrompt({model: picked, treeId, parentReplyId: null, text: 'Hi'})
    ).toThrow('ENOSPC')
    expect(turns.list(treeId)).toEqual({prompts: [], replies: []})
  })
})

describe('a streaming Reply', () => {
  let replyId: string

  beforeEach(() => {
    replyId = sendPrompt(null)
  })

  it('saves partial text about every second, not on every word', () => {
    fromHost(replyId, {type: 'TEXT_DELTA', delta: 'Hello '})
    fromHost(replyId, {type: 'TEXT_DELTA', delta: 'there'})

    expect(saved(replyId).content).toEqual([])

    vi.advanceTimersByTime(PARTIAL_SAVE_MS)

    expect(saved(replyId).content).toEqual([
      {type: 'text', text: 'Hello there'},
    ])
  })

  it('saves each part as soon as it finishes', () => {
    fromHost(replyId, {type: 'TEXT_DELTA', delta: 'Looking.'})
    fromHost(replyId, {
      type: 'TOOL_CALL_START',
      toolCallId: 't1',
      toolName: 'search',
    })

    expect(saved(replyId).content).toEqual([
      {type: 'text', text: 'Looking.'},
      {
        type: 'tool-call',
        toolCallId: 't1',
        toolName: 'search',
        args: '',
        result: null,
      },
    ])

    fromHost(replyId, {
      type: 'TOOL_RESULT',
      toolCallId: 't1',
      content: 'ok',
      isError: false,
    })

    expect(saved(replyId).content[1]).toMatchObject({
      result: {content: 'ok', isError: false},
    })
  })

  it('saves each Subagent’s row with the Reply, without its steps', () => {
    fromHost(replyId, {
      type: 'TOOL_CALL_START',
      toolCallId: 't1',
      toolName: 'Agent',
    })
    fromHost(replyId, {
      type: 'SUBAGENT_STARTED',
      subagentId: 'a1',
      toolCallId: 't1',
      task: 'Count the files',
      model: 'claude-haiku-5-5',
    })
    fromHost(replyId, {
      type: 'TEXT_DELTA',
      subagentId: 'a1',
      delta: 'Counting.',
    })
    fromHost(replyId, {
      type: 'SUBAGENT_FINISHED',
      subagentId: 'a1',
      status: 'complete',
      result: '12 files.',
      tokens: 900,
    })
    finish(replyId)

    expect(saved(replyId)).toMatchObject({
      content: [{type: 'tool-call', toolCallId: 't1', toolName: 'Agent'}],
      subagents: [
        {
          id: 'a1',
          parentId: null,
          toolCallId: 't1',
          task: 'Count the files',
          model: 'claude-haiku-5-5',
          status: 'complete',
          tokens: 900,
          result: '12 files.',
        },
      ],
    })
  })

  it('saves the end as complete with the Context size and the Context window, after which it can’t be stopped', () => {
    fromHost(replyId, {type: 'TEXT_DELTA', delta: 'Done.'})
    fromHost(replyId, {
      type: 'TOKENS',
      inputTokens: 3,
      outputTokens: 2,
      contextSize: 5,
    })
    fromHost(replyId, {
      type: 'RUN_FINISHED',
      status: 'complete',
      contextWindow: 200_000,
    })

    expect(saved(replyId)).toMatchObject({
      status: 'complete',
      content: [{type: 'text', text: 'Done.'}],
      contextSize: 5,
      contextWindow: 200_000,
    })
    expect(turns.streaming()).toEqual([])
    expect(() => turns.stop(treeId, replyId)).toThrow(
      'That Reply isn’t being written.'
    )
    expect(hostCommands).toEqual([])
  })

  it('saves why it failed, and lists it with the Reply', () => {
    fromHost(replyId, {type: 'TEXT_DELTA', delta: 'Half'})
    fromHost(replyId, {
      type: 'RUN_FINISHED',
      status: 'failed',
      failure: {code: 'connection-lost', message: 'Connection lost.'},
    })

    expect(saved(replyId)).toMatchObject({
      status: 'failed',
      content: [{type: 'text', text: 'Half'}],
      failure: {code: 'connection-lost', message: 'Connection lost.'},
    })
  })

  it('publishes approval and review events without saving any of them', () => {
    fromHost(replyId, {type: 'TEXT_DELTA', delta: 'Writing.'})
    vi.advanceTimersByTime(PARTIAL_SAVE_MS)
    const before = saved(replyId)
    const action = {kind: 'command', command: 'ls'} as const
    published = []

    fromHost(replyId, {type: 'APPROVAL_REQUESTED', approvalId: 'a1', action})
    fromHost(replyId, {
      type: 'APPROVAL_RESOLVED',
      approvalId: 'a1',
      answer: 'allow-once',
    })
    fromHost(replyId, {type: 'REVIEW_STARTED', reviewId: 'r1', action})
    fromHost(replyId, {
      type: 'REVIEW_FINISHED',
      reviewId: 'r1',
      decision: 'declined',
      reason: 'Too broad.',
    })
    vi.advanceTimersByTime(PARTIAL_SAVE_MS)

    expect(published.map(event => event.type)).toEqual([
      'APPROVAL_REQUESTED',
      'APPROVAL_RESOLVED',
      'REVIEW_STARTED',
      'REVIEW_FINISHED',
    ])
    expect(saved(replyId)).toEqual(before)
  })

  it('publishes each event after saving what it needed to', () => {
    const savedWhenFinished: string[] = []
    whenPublished = event => {
      if (event.type === 'RUN_FINISHED') {
        savedWhenFinished.push(saved(replyId).status)
      }
    }

    fromHost(replyId, {type: 'TEXT_DELTA', delta: 'Hi'})
    finish(replyId)

    expect(published.map(event => event.type)).toEqual([
      'TEXT_DELTA',
      'RUN_FINISHED',
    ])
    expect(savedWhenFinished).toEqual(['complete'])
  })

  it('keeps what it shows for a window that connects mid-stream', () => {
    fromHost(replyId, {type: 'TEXT_DELTA', delta: 'Half a '})
    fromHost(replyId, {type: 'TEXT_DELTA', delta: 'sentence'})
    compact(replyId, 'b1')

    expect(turns.streaming()).toEqual([
      {
        treeId,
        replyId,
        status: 'streaming',
        content: [{type: 'text', text: 'Half a sentence'}],
        contextSize: null,
        contextWindow: null,
        failure: null,
        compacted: true,
        rebuilt: false,
        subagents: [],
      },
    ])
  })

  it('saves the Model its Provider reports', () => {
    record(replyId)

    expect(saved(replyId).model).toBe('claude-haiku-5-5')
  })

  it('tells how it ended, on the Model its Provider reports, why it failed and that nothing was heard', () => {
    const failure = {
      code: 'needs-app-update',
      message: 'Update the app to use this Model.',
    } as const

    record(replyId)

    fromHost(replyId, {type: 'RUN_FINISHED', status: 'failed', failure})

    expect(finished).toEqual([
      {
        provider: 'claude',
        treeId,
        replyId,
        status: 'failed',
        model: 'claude-haiku-5-5',
        failure,
        heard: false,
      },
    ])
  })

  it('tells that its vendor program was heard once it streamed content', () => {
    record(replyId)

    fromHost(replyId, {type: 'TEXT_DELTA', delta: 'Half'})
    fromHost(replyId, {type: 'RUN_FINISHED', status: 'stopped'})

    expect(finished).toMatchObject([{replyId, status: 'stopped', heard: true}])
  })
})

function compact(replyId: string, boundaryId: string) {
  fromHost(replyId, {
    type: 'CONTEXT_COMPACTED',
    sessionId: 's1',
    boundaryId,
  })
}

function compactionsRecorded() {
  const {provider, sessionId, boundaryId, replyId} = schema.compactions

  return db
    .select({provider, sessionId, boundaryId, replyId})
    .from(schema.compactions)
    .all()
}

describe('the Compaction Settings', () => {
  it('go with each Reply as they are when it starts, a Retry’s too', () => {
    const first = savedRoot()

    compactionSettings = {auto: false, threshold: 150_000}

    const sent = turns.sendPrompt({
      model: picked,
      treeId,
      parentReplyId: first,
      text: 'Hi',
    })

    if (!sent) throw new Error('The Reply it answers is gone')

    expect(hostCommands).toEqual([
      expect.objectContaining({
        request: expect.objectContaining({
          compactionSettings: {auto: false, threshold: 150_000},
        }),
      }),
    ])

    hostCommands = []
    fail(sent.reply.id)

    compactionSettings = {auto: true, threshold: 120_000}
    turns.retry(treeId, sent.reply.id)

    expect(hostCommands).toEqual([
      expect.objectContaining({
        request: expect.objectContaining({
          compactionSettings: {auto: true, threshold: 120_000},
        }),
      }),
    ])
  })
})

describe('a Compaction', () => {
  it('is recorded against the Provider session with Claude’s boundary before it is published, and marks only the Reply it happened in', () => {
    const first = savedRoot()
    const replyId = sendPrompt(first)
    const recordedWhenPublished: number[] = []
    whenPublished = () => {
      recordedWhenPublished.push(compactionsRecorded().length)
    }

    compact(replyId, 'b1')

    expect(compactionsRecorded()).toEqual([
      {provider: 'claude', sessionId: 's1', boundaryId: 'b1', replyId},
    ])
    expect(recordedWhenPublished).toEqual([1])
    expect(published).toMatchObject([{type: 'CONTEXT_COMPACTED', replyId}])
    expect(saved(replyId).compacted).toBe(true)
    expect(saved(first).compacted).toBe(false)
  })

  it('is recorded each time the session compacts during one Reply', () => {
    const replyId = sendPrompt(null)

    compact(replyId, 'b1')
    compact(replyId, 'b2')

    expect(compactionsRecorded()).toEqual([
      {provider: 'claude', sessionId: 's1', boundaryId: 'b1', replyId},
      {provider: 'claude', sessionId: 's1', boundaryId: 'b2', replyId},
    ])
  })

  it('of a Subagent is not recorded, and leaves the Reply unmarked', () => {
    const replyId = sendPrompt(null)

    fromHost(replyId, {
      type: 'CONTEXT_COMPACTED',
      subagentId: 'sub-1',
      sessionId: 's1',
      boundaryId: 'b1',
    })

    expect(compactionsRecorded()).toEqual([])
    expect(saved(replyId).compacted).toBe(false)
    expect(turns.streaming()).toMatchObject([{replyId, compacted: false}])
  })

  it('stops marking a Reply that is retried, and stays recorded against the session', () => {
    const replyId = sendPrompt(null)
    compact(replyId, 'b1')
    fail(replyId)

    const retried = turns.retry(treeId, replyId)

    expect(retried?.compacted).toBe(false)
    expect(saved(replyId).compacted).toBe(false)
    expect(compactionsRecorded()).toEqual([
      {provider: 'claude', sessionId: 's1', boundaryId: 'b1', replyId: null},
    ])
  })

  it('stays recorded against the session when its Reply is deleted', () => {
    const replyId = sendPrompt(savedRoot())
    compact(replyId, 'b1')
    finish(replyId)

    turns.deletePrompt(treeId, saved(replyId).promptId)

    expect(compactionsRecorded()).toEqual([
      {provider: 'claude', sessionId: 's1', boundaryId: 'b1', replyId: null},
    ])
  })
})

function storeEntries(uuids: (string | null)[], sessionId = 's1') {
  createSessions(db, () => undefined).handle('claude', {
    op: 'append',
    key: {projectKey: 'project', sessionId},
    entries: uuids.map(uuid =>
      uuid === null ? {type: 'mode'} : {type: 'entry', uuid}
    ),
  })
}

function compactedThread() {
  const first = savedRoot()
  const second = savedAt(first, 'm2')
  const third = savedAt(second, 'm3', 's1', 'b1')
  storeEntries(['p-m1', 'm1', 'p-m2', 'm2', 'p-m3', 'b1', 'm3'])
  hostCommands = []

  return {first, second, third}
}

const forkedBeforeCompaction = {
  type: 'fork',
  sessionId: 's1',
  messageId: 'm1',
  servedThrough: 'm1',
}

function pendingCut(replyId: string) {
  return db
    .select({dropFrom: schema.replies.sessionDropFrom})
    .from(schema.replies)
    .where(eq(schema.replies.id, replyId))
    .get()?.dropFrom
}

describe('a Reply before a Compaction in its Claude session', () => {
  it('starts a Branch in a fork of the session served only through it', () => {
    const {first} = compactedThread()

    sendInstead(first)

    expect(sessionsStarted()).toEqual([forkedBeforeCompaction])
  })

  it('takes the next Prompt after deleting Turns in such a fork, with no cut, which spends the cut', () => {
    const {first, second} = compactedThread()
    turns.deletePrompt(treeId, promptOf(second))
    hostCommands = []

    const sent = sendInstead(first)

    expect(sessionsStarted()).toEqual([forkedBeforeCompaction])
    expect(pendingCut(first)).toBe('p-m2')

    storePrompt(sent.reply.id, 's2')

    expect(pendingCut(first)).toBeNull()
  })

  it('retries a Prompt that failed after it in such a fork, without rewinding, as does a Prompt sent in the failed one’s place', () => {
    const first = savedRoot()
    const failed = sendPrompt(first, 'Far too long')
    const promptId = storePrompt(failed)
    compact(failed, 'b1')
    storeEntries(['m1', promptId, 'b1'])
    fail(failed)

    turns.retry(treeId, failed)

    expect(sessionsStarted()).toEqual([forkedBeforeCompaction])

    fail(failed)
    hostCommands = []
    sendInstead(first)

    expect(sessionsStarted()).toEqual([forkedBeforeCompaction])
  })

  it('forks after a stopped Reply’s own Prompt when its Provider never saved it', () => {
    const first = savedRoot()
    const cutShort = sendPrompt(first, 'And then?')
    recordPrompt(cutShort, 'p-cut-short')
    stopUnrecorded(cutShort)
    const below = savedAt(cutShort, 'm3', 's1', 'b1')
    storeEntries(['m1', 'p-cut-short', 'p-m3', 'b1', 'm3'])
    turns.deletePrompt(treeId, promptOf(below))
    hostCommands = []

    sendInstead(cutShort)

    expect(sessionsStarted()).toEqual([
      {
        type: 'fork',
        sessionId: 's1',
        messageId: 'p-cut-short',
        servedThrough: 'p-cut-short',
      },
    ])
  })
})

describe('a stopped Reply its Provider never saved, whose Turn compacted the session', () => {
  it('takes the next Prompt in a fork served through its own Prompt, which the AI still remembers', () => {
    const first = savedRoot()
    const cutShort = sendPrompt(first, 'And then?')
    recordPrompt(cutShort, 'p-cut-short')
    compact(cutShort, 'b1')
    stopUnrecorded(cutShort)
    storeEntries(['m1', 'p-cut-short', 'b1'])

    sendInstead(cutShort)

    expect(sessionsStarted()).toEqual([
      {
        type: 'fork',
        sessionId: 's1',
        messageId: 'p-cut-short',
        servedThrough: 'p-cut-short',
      },
    ])
  })
})

describe('a Thread summary on the Reply’s own Model', () => {
  it('reads a fork of the Reply’s session, served only through it once the session compacted after it, and asks the host nothing', () => {
    const {first, third} = compactedThread()

    expect(turns.summaryFork(treeId, first, HAIKU)).toEqual({
      sessionId: 's1',
      messageId: 'm1',
      servedThrough: 'm1',
      subagentIds: [],
    })
    expect(turns.summaryFork(treeId, third, HAIKU)).toEqual({
      sessionId: 's1',
      messageId: 'm3',
      subagentIds: [],
    })
    expect(hostCommands).toEqual([])
  })

  it('carries the ids of the Thread’s Subagents on that Provider', () => {
    const root = sendPrompt(null)
    fromHost(root, {
      type: 'SUBAGENT_STARTED',
      subagentId: 'a1',
      task: null,
      model: null,
    })
    record(root)
    finish(root)

    expect(turns.summaryFork(treeId, root, HAIKU)?.subagentIds).toEqual(['a1'])
    expect(
      turns.summaryFork(treeId, root, {provider: 'chatgpt', model: 'gpt-5'})
    ).toBeNull()
  })

  it('has nothing to fork from a Reply its Provider never saved', () => {
    const cutShort = sendPrompt(null)
    stopUnrecorded(cutShort)

    expect(turns.summaryFork(treeId, cutShort, picked)).toBeNull()
  })
})

describe('the Context window of a Model', () => {
  it('is the one the newest Reply on that Provider and Model reported', () => {
    const older = sendPrompt(null)
    fromHost(older, {
      type: 'RUN_FINISHED',
      status: 'complete',
      contextWindow: 200_000,
    })
    clock = new Date(clock.getTime() + 1000)
    const newer = sendPrompt(older)
    fromHost(newer, {
      type: 'RUN_FINISHED',
      status: 'complete',
      contextWindow: 1_000_000,
    })
    clock = new Date(clock.getTime() + 1000)
    const unreported = sendPrompt(newer)
    finish(unreported)

    expect(turns.contextWindow(picked)).toBe(1_000_000)
    expect(turns.contextWindow(HAIKU)).toBeNull()
  })
})

describe('a Reply after a Compaction in its Claude session', () => {
  it('still rewinds for a Retry, cuts after deleting Turns and forks the whole session for a Branch', () => {
    const first = savedRoot()
    const second = savedAt(first, 'm2', 's1', 'b1')
    const third = savedAt(second, 'm3')
    const failed = sendPrompt(third, 'And then?')
    const failedPrompt = storePrompt(failed)
    storeEntries(['m1', 'p-m2', 'b1', 'm2', 'p-m3', 'm3', failedPrompt])
    fail(failed)

    turns.retry(treeId, failed)

    expect(sessionsStarted()).toEqual([
      {type: 'rewind', sessionId: 's1', messageId: 'm3'},
    ])

    fail(failed)
    turns.deletePrompt(treeId, promptOf(third))
    hostCommands = []
    sendInstead(second)
    sendInstead(second)

    expect(sessionsStarted()).toEqual([
      {
        type: 'cut',
        sessionId: 's1',
        messageId: 'm2',
        keepThrough: 'm2',
        dropFrom: 'p-m3',
      },
      {type: 'fork', sessionId: 's1', messageId: 'm2'},
    ])
  })
})

describe('a host crash and quitting', () => {
  it('fails a crashed host’s Replies with the text they last showed', () => {
    const replyId = sendPrompt(null)
    fromHost(replyId, {type: 'TEXT_DELTA', delta: 'Cut off mid'})

    turns.hostCrashed('claude')

    expect(saved(replyId)).toMatchObject({
      status: 'failed',
      content: [{type: 'text', text: 'Cut off mid'}],
    })
    expect(published.at(-1)).toEqual({
      type: 'RUN_FINISHED',
      treeId,
      replyId,
      status: 'failed',
      failure: {code: 'host-crashed', message: 'Claude stopped unexpectedly.'},
    })
    expect(turns.streaming()).toEqual([])
  })

  it('leaves another Provider’s Replies streaming', () => {
    const replyId = sendPrompt(null)

    turns.hostCrashed('chatgpt')

    expect(saved(replyId).status).toBe('streaming')
  })

  it('counts and stops a Provider’s Replies, saying why, and tells its host', () => {
    const firstTree = treeId
    const first = sendPrompt(null)
    fromHost(first, {type: 'TEXT_DELTA', delta: 'Half a'})
    treeId = createTrees(db).create(createdAt, '', DEFAULT_TREE_TOOLS).id
    const second = sendPrompt(null)
    const why = {code: 'provider-removed', message: 'Removed.'} as const

    expect(turns.runningOn('claude')).toBe(2)
    expect(turns.runningOn('chatgpt')).toBe(0)

    turns.stopAllOn('claude', why)

    expect(saved(second)).toMatchObject({status: 'stopped', failure: why})
    treeId = firstTree
    expect(saved(first)).toMatchObject({
      status: 'stopped',
      content: [{type: 'text', text: 'Half a'}],
      failure: why,
    })
    expect(hostCommands.slice(-2)).toEqual([
      {type: 'reply.stop', replyId: first},
      {type: 'reply.stop', replyId: second},
    ])
    expect(finished.map(({replyId, status}) => ({replyId, status}))).toEqual([
      {replyId: first, status: 'stopped'},
      {replyId: second, status: 'stopped'},
    ])
    expect(turns.runningOn('claude')).toBe(0)
  })

  it('stops a Provider’s Replies even when its host can’t be reached', () => {
    const replyId = sendPrompt(null)
    hostReachable = false

    turns.stopAllOn('claude', {code: 'provider-removed', message: 'Removed.'})

    expect(saved(replyId).status).toBe('stopped')
  })

  it('saves partial text at once when the app quits, leaving no timer', () => {
    const replyId = sendPrompt(null)
    fromHost(replyId, {type: 'TEXT_DELTA', delta: 'Half a'})

    turns.quitting()

    expect(saved(replyId)).toMatchObject({
      status: 'streaming',
      content: [{type: 'text', text: 'Half a'}],
    })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('marks a Reply the last run left streaming as interrupted at launch, continued in a new session', () => {
    const replyId = sendPrompt(null)
    fromHost(replyId, {type: 'TEXT_DELTA', delta: 'Half a'})
    turns.quitting()

    turns = launch()

    expect(saved(replyId)).toMatchObject({
      status: 'interrupted',
      content: [{type: 'text', text: 'Half a'}],
      failure: null,
    })

    turns.sendPrompt({
      model: picked,
      treeId,
      parentReplyId: replyId,
      text: 'Go on',
    })

    expect(sessionsStarted()).toEqual([null])
  })
})

function found(query: string) {
  return createSearch(db)
    .trees({query, filters: NO_SEARCH_FILTERS, sort: 'best'}, clock)
    .flatMap(hit => hit.matches.map(match => match.replyId ?? 'prompt'))
}

describe('search', () => {
  it('finds a Prompt once it is sent, and its Reply only once it finishes', () => {
    const replyId = sendPrompt(null, 'Tell me about Kafka')
    fromHost(replyId, {type: 'TEXT_DELTA', delta: 'Partitions'})
    vi.advanceTimersByTime(PARTIAL_SAVE_MS)

    expect(found('kafka')).toEqual(['prompt'])
    expect(found('partitions')).toEqual([])

    finish(replyId)

    expect(found('partitions')).toEqual([replyId])
  })

  it('finds what a Reply the last run left streaming showed, once it is marked interrupted at launch', () => {
    const replyId = sendPrompt(null)
    fromHost(replyId, {type: 'TEXT_DELTA', delta: 'Half an answer'})
    turns.quitting()

    turns = launch()

    expect(found('answer')).toEqual([replyId])
  })
})

describe('a Prompt answering a Reply', () => {
  it('is refused from a Reply still streaming', () => {
    const replyId = sendPrompt(null)
    record(replyId)

    expect(() =>
      turns.sendPrompt({
        model: picked,
        treeId,
        parentReplyId: replyId,
        text: 'More',
      })
    ).toThrow('Wait for this Reply to finish before continuing.')
    expect(hostCommands).toEqual([])
  })

  it('starts a session, given the whole Thread, from a Reply its Provider never saved', () => {
    const replyId = sendPrompt(null)
    fromHost(replyId, {type: 'TEXT_DELTA', delta: 'Hello.'})
    finish(replyId)

    turns.sendPrompt({
      model: picked,
      treeId,
      parentReplyId: replyId,
      text: 'More',
    })

    expect(hostCommands).toMatchObject([
      {
        request: {
          session: null,
          thread: [
            {
              prompt: 'Hi',
              reply: [{type: 'text', text: 'Hello.'}],
              label: null,
            },
          ],
        },
      },
    ])
  })

  it('starts a Branch from a Reply that already has a Prompt after it, forking its session', () => {
    const replyId = savedRoot()

    const sent = turns.sendPrompt({
      model: HAIKU,
      treeId,
      parentReplyId: replyId,
      text: 'And then?',
    })

    expect(sent?.prompt).toMatchObject({parentReplyId: replyId})
    expect(hostCommands).toEqual([
      {
        type: 'reply.start',
        request: {
          treeId,
          replyId: sent?.reply.id,
          model: 'claude-haiku-5-5',
          systemPrompt: expect.stringContaining(`/trees/${treeId}`),
          prompt: {
            text: 'And then?',
            attachments: [],
            messageId: expect.any(String),
          },
          vendorProgram,
          workingCopy: `/trees/${treeId}`,
          session: {
            sessionId: 's1',
            messageId: 'm1',
            type: 'continue',
          },
          thread: [
            {
              prompt: 'Hi',
              attachments: [],
              reply: [],
              subagents: [],
              label: null,
            },
          ],
          subagentIds: [],
          compactionSettings: {auto: true, threshold: null},
          systemPromptChanged: false,
          tools: DEFAULT_TREE_TOOLS,
          mcpServers: [],
          skills: [],
          skillRoots: [],
          permissionMode: 'full-access',
          hiddenFolders: ['/providers', '/tree-stores', attachmentsDir],
          treesFolder: '/trees',
          workingCopiesFolder: '/working-copies',
          attachmentFolders: {
            own: path.join(treeAttachmentsDir, treeId),
            all: treeAttachmentsDir,
          },
          grants: [],
        },
      },
    ])

    turns.sendPrompt({
      model: picked,
      treeId,
      parentReplyId: replyId,
      text: 'Or instead?',
    })

    expect(sessionsStarted()).toEqual([
      {sessionId: 's1', messageId: 'm1', type: 'continue'},
      {sessionId: 's1', messageId: 'm1', type: 'fork'},
    ])
  })

  it('streams a Branch while the other Branch’s Reply is still being written', () => {
    const replyId = savedRoot()

    const one = sendPrompt(replyId, 'More')
    const two = sendPrompt(replyId, 'Or instead?')

    expect(
      turns
        .streaming()
        .map(streaming => streaming.replyId)
        .toSorted()
    ).toEqual([one, two].toSorted())
  })
})

function listed(id: string, name: string, resolvesTo: string | null = null) {
  return {id, name, isDefault: false, resolvesTo, needsAppUpdate: false}
}

function requests() {
  return hostCommands.flatMap(command =>
    command.type === 'reply.start' ? [command.request] : []
  )
}

function recordIn(replyId: string, sessionId: string) {
  turns.hostRecorded('claude', {
    type: 'REPLY_RECORDED',
    treeId,
    replyId,
    model: 'claude-haiku-5-5',
    session: {sessionId, messageId: `m-${replyId}`},
  })
  finish(replyId)
}

describe('a changed System prompt', () => {
  it('tells the host the session started in another Working copy, whose folder the System prompt named, and nothing for a Thread that goes on in its own', () => {
    const root = savedRoot()

    function flagsSending(text: string) {
      hostCommands = []

      if (
        !turns.sendPrompt({model: picked, treeId, parentReplyId: root, text})
      ) {
        throw new Error('The Reply it answers is gone')
      }

      return requests().map(request => request.systemPromptChanged)
    }

    const goesOn = flagsSending('And then?')
    workingCopyId = crypto.randomUUID()
    const forked = flagsSending('Or else?')

    expect([...goesOn, ...forked]).toEqual([false, true])
  })

  it('tells the host the session started under another Permission mode, which the files section names, and nothing for the same mode or for a session started before Replies kept their mode', () => {
    const root = savedRoot()

    function flagSending() {
      hostCommands = []

      if (
        !turns.sendPrompt({
          model: picked,
          treeId,
          parentReplyId: root,
          text: 'And then?',
        })
      ) {
        throw new Error('The Reply it answers is gone')
      }

      return requests().map(request => request.systemPromptChanged)
    }

    const same = flagSending()
    createTrees(db).setPermissionMode(treeId, 'supervised')
    const changed = flagSending()
    db.update(schema.replies)
      .set({permissionMode: null})
      .where(eq(schema.replies.id, root))
      .run()
    const before = flagSending()

    expect([...same, ...changed, ...before]).toEqual([false, true, false])
  })

  it('counts a retried Reply as started under the mode of its Retry', () => {
    const root = sendPrompt(null)
    fail(root)
    permissionMode = 'supervised'
    turns.retry(treeId, root)
    record(root)
    finish(root)
    hostCommands = []

    turns.sendPrompt({model: picked, treeId, parentReplyId: root, text: 'Next'})

    expect(requests().map(request => request.systemPromptChanged)).toEqual([
      false,
    ])
  })

  it('tells the host the session started under another one, until a Reply runs in a new session', () => {
    const root = savedRoot()
    createTrees(db).setSystemPrompt(treeId, 'Answer in French.')

    const changed = turns.sendPrompt({
      model: picked,
      treeId,
      parentReplyId: root,
      text: 'And now?',
    })

    if (!changed) throw new Error('The Reply it answers is gone')

    const flags = requests().map(request => request.systemPromptChanged)
    recordIn(changed.reply.id, 's2')
    hostCommands = []
    turns.sendPrompt({
      model: picked,
      treeId,
      parentReplyId: changed.reply.id,
      text: 'In the new session',
    })
    flags.push(...requests().map(request => request.systemPromptChanged))

    expect(flags).toEqual([true, false])
  })

  it('tells the host nothing changed for a Retry, which runs under what its Reply first ran under', () => {
    const root = savedRoot()
    const retried = sendPrompt(root, 'And then?')
    fail(retried)
    createTrees(db).setSystemPrompt(treeId, 'Answer in French.')

    turns.retry(treeId, retried)

    expect(requests().map(request => request.systemPromptChanged)).toEqual([
      false,
    ])
  })
})

function modeSent(inTree: string, parentReplyId: string | null) {
  hostCommands = []

  const sent = turns.sendPrompt({
    model: picked,
    treeId: inTree,
    parentReplyId,
    text: 'Hi',
  })

  if (!sent) throw new Error('The Reply it answers is gone')

  return {
    replyId: sent.reply.id,
    modes: requests().map(request => request.permissionMode),
  }
}

describe('a Tree’s own Permission mode', () => {
  it('runs a Tree’s Replies under its own mode while another Tree follows the global one, and under the global one once it uses it again', () => {
    const trees = createTrees(db)
    const otherTreeId = trees.create(createdAt, '', DEFAULT_TREE_TOOLS).id
    permissionMode = 'supervised'
    trees.setPermissionMode(treeId, 'full-access')

    const own = modeSent(treeId, null)
    finish(own.replyId)
    const other = modeSent(otherTreeId, null)
    trees.setPermissionMode(treeId, null)
    const followed = modeSent(treeId, own.replyId)

    expect([own.modes, other.modes, followed.modes]).toEqual([
      ['full-access'],
      ['supervised'],
      ['supervised'],
    ])
  })

  it('keeps a Reply that waits for its folder on the mode it started with, in its request and its files section, when the Tree’s own mode changes, and runs the next Reply under the new one', async () => {
    const trees = createTrees(db)
    const filled = Promise.withResolvers<void>()
    folderFilled = filled.promise
    trees.setPermissionMode(treeId, 'auto')

    const waiting = modeSent(treeId, null)
    trees.setPermissionMode(treeId, 'supervised')
    filled.resolve()
    await expect.poll(requests).toHaveLength(1)

    const started = requests().map(request => [
      request.permissionMode,
      /Permission mode is (.+?):/.exec(request.systemPrompt)?.[1],
    ])

    finish(waiting.replyId)
    folderFilled = null
    const next = modeSent(treeId, waiting.replyId)

    expect([waiting.modes, started, next.modes]).toEqual([
      [],
      [['auto', 'Auto']],
      ['supervised'],
    ])
  })
})

describe('a Prompt sent on another Provider', () => {
  const GPT = {provider: 'chatgpt', model: 'gpt-6-sol'} as const

  beforeEach(() => {
    chatgptConnected = true
    listedModels = {
      claude: [
        listed('claude-haiku-5-5', 'Haiku 5.5'),
        listed('haiku', 'Haiku', 'claude-haiku-5-5'),
        listed('claude-opus-5-5', 'Opus 5.5'),
      ],
      chatgpt: [listed('gpt-6-sol', 'GPT-6 Sol')],
    }
  })

  function switched() {
    const first = sendPrompt(null, 'Name a color.')
    fromHost(first, {type: 'TEXT_DELTA', delta: 'Teal.'})
    record(first)
    finish(first)

    const sent = turns.sendPrompt({
      model: GPT,
      treeId,
      parentReplyId: first,
      text: 'And an animal?',
    })

    if (!sent) throw new Error('Nothing was sent')

    const second = sent.reply.id
    const [request] = requests()
    turns.hostEvent('chatgpt', {
      type: 'TEXT_DELTA',
      treeId,
      replyId: second,
      delta: 'Otter.',
    })
    turns.hostRecorded('chatgpt', {
      type: 'REPLY_RECORDED',
      treeId,
      replyId: second,
      model: 'gpt-6-sol',
      session: {sessionId: 'thread-1', messageId: 'turn-1'},
    })
    turns.hostEvent('chatgpt', {
      type: 'RUN_FINISHED',
      treeId,
      replyId: second,
      status: 'complete',
    })
    hostCommands = []

    return {first, second, sent, request}
  }

  it('continues in the same Tree on the new Provider, which gets the whole Thread and no session', () => {
    const {first, sent, request} = switched()

    expect(sent.prompt).toMatchObject({treeId, parentReplyId: first})
    expect(sent.reply).toMatchObject({provider: 'chatgpt', model: 'gpt-6-sol'})
    expect(request).toMatchObject({
      model: 'gpt-6-sol',
      session: null,
      thread: [
        {
          prompt: 'Name a color.',
          reply: [{type: 'text', text: 'Teal.'}],
          label: '[Reply written by Haiku 5.5]',
        },
      ],
    })
  })

  it('gives the new Provider each earlier Prompt’s User edit with the Thread, without sizes, and none for a Prompt that had none', () => {
    const root = savedRoot()
    const edited = sendPrompt(root, 'Fix it.')
    record(edited)
    finish(edited)

    const promptId = turns
      .list(treeId)
      .replies.find(reply => reply.id === edited)?.promptId

    db.update(schema.prompts)
      .set({userEdit: [{path: 'a.txt', change: 'edited', size: 3}]})
      .where(eq(schema.prompts.id, promptId ?? ''))
      .run()
    hostCommands = []

    turns.sendPrompt({model: GPT, treeId, parentReplyId: edited, text: 'More'})
    const [request] = requests()

    expect(request?.thread[0]).not.toHaveProperty('userEdit')
    expect(request?.thread[1]?.userEdit).toEqual([
      {path: 'a.txt', change: 'edited'},
    ])
  })

  it('gives the new Provider the results of each earlier Reply’s own Subagents with the Thread, not of nested ones, and none for a Reply that had none', () => {
    const root = sendPrompt(null)
    fromHost(root, {
      type: 'SUBAGENT_STARTED',
      subagentId: 'a1',
      toolCallId: 't1',
      task: 'Count the files',
      model: 'claude-haiku-5-5',
    })
    fromHost(root, {
      type: 'SUBAGENT_STARTED',
      subagentId: 'a2',
      task: null,
      model: null,
    })
    fromHost(root, {
      type: 'SUBAGENT_STARTED',
      subagentId: 'a3',
      parentSubagentId: 'a1',
      task: 'Count one folder',
      model: null,
    })
    fromHost(root, {
      type: 'SUBAGENT_FINISHED',
      subagentId: 'a1',
      status: 'complete',
      result: '12 files.',
    })
    record(root)
    finish(root)
    const plain = sendPrompt(root, 'Thanks.')
    record(plain)
    finish(plain)

    turns.sendPrompt({model: GPT, treeId, parentReplyId: plain, text: 'More'})
    const [request] = requests()

    expect(request?.thread.map(exchange => exchange.subagents)).toEqual([
      [
        {toolCallId: 't1', task: 'Count the files', result: '12 files.'},
        {toolCallId: null, task: null, result: null},
      ],
      [],
    ])
  })

  it('gives the Provider the ids of its own Replies’ Subagents on the Thread, nested ones too, in Thread order, and none of another Provider’s', () => {
    const root = sendPrompt(null)
    fromHost(root, {
      type: 'SUBAGENT_STARTED',
      subagentId: 'a1',
      task: null,
      model: null,
    })
    fromHost(root, {
      type: 'SUBAGENT_STARTED',
      subagentId: 'a2',
      parentSubagentId: 'a1',
      task: null,
      model: null,
    })
    record(root)
    finish(root)

    const sent = turns.sendPrompt({
      model: GPT,
      treeId,
      parentReplyId: root,
      text: 'Next',
    })

    if (!sent) throw new Error('Nothing was sent')

    const gpt = sent.reply.id
    turns.hostEvent('chatgpt', {
      type: 'SUBAGENT_STARTED',
      treeId,
      replyId: gpt,
      subagentId: 'g1',
      task: null,
      model: null,
    })
    turns.hostEvent('chatgpt', {
      type: 'RUN_FINISHED',
      treeId,
      replyId: gpt,
      status: 'complete',
    })
    const last = sendPrompt(gpt, 'Back')
    fromHost(last, {
      type: 'SUBAGENT_STARTED',
      subagentId: 'a3',
      task: null,
      model: null,
    })
    finish(last)

    turns.sendPrompt({model: picked, treeId, parentReplyId: last, text: 'More'})
    turns.sendPrompt({model: GPT, treeId, parentReplyId: last, text: 'More'})

    expect(requests().map(request => request.subagentIds)).toEqual([
      ['a1', 'a2', 'a3'],
      ['g1'],
    ])
  })

  it('is refused while the new Provider isn’t ready, adding nothing to the Tree', () => {
    const replyId = savedRoot()
    const before = turns.list(treeId)
    chatgptConnected = false

    expect(() =>
      turns.sendPrompt({
        model: GPT,
        treeId,
        parentReplyId: replyId,
        text: 'More',
      })
    ).toThrow('Connect ChatGPT to continue this Thread.')
    expect(turns.list(treeId)).toEqual(before)
    expect(hostCommands).toEqual([])
  })

  it('rebuilds on the first Provider when the Thread comes back to it, labeling only the other Model’s Reply', () => {
    const {second} = switched()

    turns.sendPrompt({
      model: {provider: 'claude', model: 'haiku'},
      treeId,
      parentReplyId: second,
      text: 'List both.',
    })

    expect(requests()).toMatchObject([
      {
        session: null,
        thread: [
          {prompt: 'Name a color.', label: null},
          {
            prompt: 'And an animal?',
            reply: [{type: 'text', text: 'Otter.'}],
            label: '[Reply written by GPT-6 Sol]',
          },
        ],
      },
    ])
  })

  it('keeps the session on another Model of the same Provider, whose Reply is labeled all the same', () => {
    const replyId = savedRoot()

    turns.sendPrompt({
      model: {provider: 'claude', model: 'claude-opus-5-5'},
      treeId,
      parentReplyId: replyId,
      text: 'More',
    })

    expect(requests()).toMatchObject([
      {
        session: {type: 'continue', sessionId: 's1', messageId: 'm1'},
        thread: [{prompt: 'Hi', label: '[Reply written by Haiku 5.5]'}],
      },
    ])
  })

  it('retries a failed hand-over with the whole Thread and no session again', () => {
    const replyId = savedRoot()

    const sent = turns.sendPrompt({
      model: GPT,
      treeId,
      parentReplyId: replyId,
      text: 'More',
    })

    if (!sent) throw new Error('Nothing was sent')

    turns.hostPromptRecorded('chatgpt', {
      type: 'PROMPT_RECORDED',
      treeId,
      replyId: sent.reply.id,
      session: {sessionId: 'thread-1', messageId: 'turn-1'},
    })
    turns.hostEvent('chatgpt', {
      type: 'RUN_FINISHED',
      treeId,
      replyId: sent.reply.id,
      status: 'failed',
      failure: {code: 'provider-error', message: 'No.'},
    })
    hostCommands = []

    turns.retry(treeId, sent.reply.id)

    expect(requests()).toMatchObject([
      {
        session: null,
        thread: [{prompt: 'Hi', label: '[Reply written by Haiku 5.5]'}],
      },
    ])
  })

  it('goes on in the Reply’s own session when a Prompt on its Provider takes the place of a failed hand-over', () => {
    const replyId = savedRoot()

    const sent = turns.sendPrompt({
      model: GPT,
      treeId,
      parentReplyId: replyId,
      text: 'More',
    })

    if (!sent) throw new Error('Nothing was sent')

    turns.hostEvent('chatgpt', {
      type: 'RUN_FINISHED',
      treeId,
      replyId: sent.reply.id,
      status: 'failed',
      failure: {code: 'provider-error', message: 'No.'},
    })
    hostCommands = []

    turns.sendPrompt({
      model: HAIKU,
      treeId,
      parentReplyId: replyId,
      text: 'More',
    })

    expect(sessionsStarted()).toEqual([
      {type: 'continue', sessionId: 's1', messageId: 'm1'},
    ])
  })

  it('starts a session from a Reply cut short on another Provider than the Reply above it', () => {
    const replyId = savedRoot()

    const sent = turns.sendPrompt({
      model: GPT,
      treeId,
      parentReplyId: replyId,
      text: 'More',
    })

    if (!sent) throw new Error('Nothing was sent')

    turns.hostEvent('chatgpt', {
      type: 'RUN_FINISHED',
      treeId,
      replyId: sent.reply.id,
      status: 'stopped',
    })
    hostCommands = []

    turns.sendPrompt({
      model: GPT,
      treeId,
      parentReplyId: sent.reply.id,
      text: 'Go on.',
    })

    expect(sessionsStarted()).toEqual([null])
  })
})

describe('continuing from a Reply its Provider never saved', () => {
  it('forks the session before it for a second Prompt into the stopped Reply', () => {
    const replyId = savedRoot()
    const cutShort = sendPrompt(replyId, 'And then?')
    stopUnrecorded(cutShort)

    turns.sendPrompt({
      model: picked,
      treeId,
      parentReplyId: cutShort,
      text: 'Go on',
    })
    turns.sendPrompt({
      model: picked,
      treeId,
      parentReplyId: cutShort,
      text: 'Or instead?',
    })

    expect(sessionsStarted()).toEqual([
      {sessionId: 's1', messageId: 'm1', type: 'continue'},
      {sessionId: 's1', messageId: 'm1', type: 'fork'},
    ])
  })

  it('starts a Branch from a stopped Reply after its own Prompt, when the app’s copy of the session holds it', () => {
    const first = savedRoot()
    const cutShort = sendPrompt(first, 'And then?')
    recordPrompt(cutShort, 'p-cut-short')
    stopUnrecorded(cutShort)
    savedAt(cutShort, 'm3')
    storeEntries(['m1', 'p-cut-short', 'p-m3', 'm3'])
    hostCommands = []

    sendInstead(cutShort)

    expect(sessionsStarted()).toEqual([
      {type: 'fork', sessionId: 's1', messageId: 'p-cut-short'},
    ])
  })

  it('goes on in the session a stopped Reply forked into, which alone holds its Prompt, and forks that session for a Branch', () => {
    const first = savedRoot()
    savedAt(first, 'm2')
    const cutShort = sendPrompt(first, 'Another way')
    recordPrompt(cutShort, 'p-cut-short', 's2')
    stopUnrecorded(cutShort)
    storeEntries(['m1', 'p-cut-short'], 's2')
    hostCommands = []

    sendInstead(cutShort)
    sendInstead(cutShort)

    expect(sessionsStarted()).toEqual([
      {type: 'continue', sessionId: 's2', messageId: 'p-cut-short'},
      {type: 'fork', sessionId: 's2', messageId: 'p-cut-short'},
    ])
  })
})

const PDF_SHA256 =
  '0716f9264c9fe19f5d7455276107f3ddcc1d3497f63d60689a73558ae8a1bf5e'

const PNG_SHA256 =
  '4c4b6a3be1314ab86138bef4314dde022e600960d8689a2c8f8631802d20dab6'

const JPEG_SHA256 =
  '6e568e1f67fba258184c78181539e5e8fdee447e49bb706fc0ea34fbf12336a5'

const BINARY_SHA256 =
  'ae4b3280e56e2faf83f414a6e3dabe9d5fbe18976544c05fed121accb85b53fc'

function sentWithPrompts() {
  return requests().map(request => request.prompt.attachments)
}

function linksDir() {
  return path.join(treeAttachmentsDir, treeId)
}

function linkedPdf(name: string) {
  return path.join(linksDir(), PDF_SHA256, name)
}

function linkedPng(name: string) {
  return path.join(linksDir(), PNG_SHA256, name)
}

function keptPng(name: string) {
  return path.join(attachmentsDir, PNG_SHA256, name)
}

describe('a Prompt with attachments', () => {
  const GPT = {provider: 'chatgpt', model: 'gpt-6-sol'} as const
  const PDF = new TextEncoder().encode('%PDF-1.7\n')
  const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const JPEG = Uint8Array.from([0xff, 0xd8, 0xff])

  const LARGE_PNG = new Uint8Array(9.5 * 1024 * 1024)
  LARGE_PNG.set(PNG)

  let attachments: ReturnType<typeof createAttachments>
  let droppedPaths: Map<string, string>

  beforeEach(() => {
    chatgptConnected = true
    listedModels = {
      claude: [listed('fake', 'Fake')],
      chatgpt: [listed('gpt-6-sol', 'GPT-6 Sol')],
    }
    droppedPaths = new Map()
    attachments = createAttachments({
      db,
      dir: attachmentsDir,
      links: treeAttachmentsDir,
      droppedPath: fileId => droppedPaths.get(fileId) ?? null,
      extract: async () => ({type: 'unsupported'}),
    })
  })

  async function attach(
    name: string,
    bytes: Uint8Array<ArrayBuffer>,
    shrunk?: Uint8Array<ArrayBuffer>
  ) {
    return attachments.add({type: 'pasted', name, bytes}, shrunk)
  }

  function sendWith(
    parentReplyId: string | null,
    attachmentIds: string[],
    model: typeof picked | typeof GPT = picked
  ) {
    const sent = turns.sendPrompt({
      model,
      treeId,
      parentReplyId,
      text: 'Look.',
      attachmentIds,
    })

    if (!sent) throw new Error('Nothing was sent')

    return sent
  }

  function answered(attachmentIds: string[]) {
    const {reply} = sendWith(null, attachmentIds)
    record(reply.id)
    finish(reply.id)
    hostCommands = []

    return reply.id
  }

  it('lists them in the order sent, and gives the host each one’s path, ending in its name, with how Claude takes it inline', async () => {
    const image = await attach('chart.png', PNG)
    const pdf = await attach('report.pdf', PDF)
    const binary = await attach('data.bin', Uint8Array.from([0, 1, 2]))

    const sent = sendWith(null, [pdf.id, image.id, binary.id])

    expect(sent.prompt.attachments).toEqual([pdf, image, binary])
    expect(turns.list(treeId).prompts).toMatchObject([
      {attachments: [pdf, image, binary]},
    ])
    expect(sentWithPrompts()).toEqual([
      [
        {
          name: 'report.pdf',
          path: linkedPdf('report.pdf'),
          folder: false,
          inline: {type: 'pdf'},
          extraction: null,
        },
        {
          name: 'chart.png',
          path: linkedPng('chart.png'),
          folder: false,
          inline: {
            type: 'image',
            mediaType: 'image/png',
            path: keptPng('chart.png'),
          },
          extraction: null,
        },
        {
          name: 'data.bin',
          path: path.join(linksDir(), BINARY_SHA256, 'data.bin'),
          folder: false,
          inline: null,
          extraction: null,
        },
      ],
    ])
  })

  it('sends an image’s shrunk copy inline in its place, beside the original’s path', async () => {
    const image = await attach('photo.png', PNG, JPEG)

    sendWith(null, [image.id])

    expect(sentWithPrompts()).toEqual([
      [
        {
          name: 'photo.png',
          path: linkedPng('photo.png'),
          folder: false,
          inline: {
            type: 'image',
            mediaType: 'image/jpeg',
            path: path.join(attachmentsDir, 'shrunk', `${JPEG_SHA256}.jpg`),
          },
          extraction: null,
        },
      ],
    ])
  })

  it('gives the host a dropped folder as its own path, never inline', async () => {
    const fileId = crypto.randomUUID()
    droppedPaths.set(fileId, attachmentsDir)
    const folder = await attachments.add({type: 'dropped', fileId})

    sendWith(null, [folder.id])

    expect(sentWithPrompts()).toEqual([
      [
        {
          name: path.basename(attachmentsDir),
          path: attachmentsDir,
          folder: true,
          inline: null,
          extraction: null,
        },
      ],
    ])
  })

  it('is refused for an attachment main never gave out, saving nothing', () => {
    expect(() => sendWith(null, [crypto.randomUUID()])).toThrow(
      'An attachment is no longer available. Attach it again.'
    )
    expect(turns.list(treeId)).toEqual({prompts: [], replies: []})
    expect(hostCommands).toEqual([])
  })

  it('refuses 85.5 MiB of images, saving nothing, and sends 76 MiB', async () => {
    const image = await attach('scan.png', LARGE_PNG)
    const eight = Array.from({length: 8}, () => image.id)

    expect(() => sendWith(null, [...eight, image.id])).toThrow(
      'A Prompt sends up to 80 MiB of images; these come to more. Remove some and send again.'
    )
    expect(turns.list(treeId)).toEqual({prompts: [], replies: []})
    expect(hostCommands).toEqual([])

    sendWith(null, eight)

    expect(requests()).toHaveLength(1)
  })

  it('gives the Model’s paths as hard links in a folder of the Tree’s own, the same under Supervised, and names that folder and the one holding every Tree’s to the host', async () => {
    const pdf = await attach('report.pdf', PDF)

    const {reply} = sendWith(null, [pdf.id])
    record(reply.id)
    finish(reply.id)
    permissionMode = 'supervised'
    sendWith(reply.id, [pdf.id])

    const sent = requests()

    expect(sent.map(request => request.prompt.attachments[0]?.path)).toEqual([
      linkedPdf('report.pdf'),
      linkedPdf('report.pdf'),
    ])
    expect(sent.map(request => request.attachmentFolders)).toEqual(
      [1, 2].map(() => ({own: linksDir(), all: treeAttachmentsDir}))
    )
    expect(fs.statSync(linkedPdf('report.pdf'), {bigint: true}).ino).toBe(
      fs.statSync(path.join(attachmentsDir, PDF_SHA256, 'report.pdf'), {
        bigint: true,
      }).ino
    )
  })

  it('links an attachment two Trees hold into each Tree’s folder', async () => {
    const pdf = await attach('report.pdf', PDF)
    const first = treeId
    sendWith(null, [pdf.id])
    treeId = createTrees(db).create(createdAt, '', DEFAULT_TREE_TOOLS).id
    sendWith(null, [pdf.id])

    const paths = requests().map(request => request.prompt.attachments[0]?.path)

    expect(paths).toEqual([
      path.join(treeAttachmentsDir, first, PDF_SHA256, 'report.pdf'),
      linkedPdf('report.pdf'),
    ])
    expect(paths.map(linked => fs.readFileSync(linked ?? '', 'utf8'))).toEqual([
      '%PDF-1.7\n',
      '%PDF-1.7\n',
    ])
  })

  it('makes the links of every earlier Prompt in the Thread again before a Reply, for a Tree that has none', async () => {
    const pdf = await attach('report.pdf', PDF)
    const first = answered([pdf.id])
    fs.rmSync(treeAttachmentsDir, {recursive: true})

    sendWith(first, [])

    expect(requests()[0]?.thread[0]?.attachments[0]?.path).toBe(
      linkedPdf('report.pdf')
    )
    expect(fs.readFileSync(linkedPdf('report.pdf'), 'utf8')).toBe('%PDF-1.7\n')
  })

  it('sends nothing and saves nothing when a link can’t be made, and says why', async () => {
    const pdf = await attach('report.pdf', PDF)
    fs.writeFileSync(linksDir(), '')

    expect(() => sendWith(null, [pdf.id])).toThrow(linksDir())
    expect(requests()).toEqual([])
    expect(db.select().from(schema.prompts).all()).toEqual([])
  })

  it('gives the host the same attachments again on a Retry', async () => {
    const pdf = await attach('report.pdf', PDF)
    const {reply} = sendWith(null, [pdf.id])
    fail(reply.id)
    hostCommands = []

    turns.retry(treeId, reply.id)

    expect(sentWithPrompts()).toEqual([
      [
        {
          name: 'report.pdf',
          path: linkedPdf('report.pdf'),
          folder: false,
          inline: {type: 'pdf'},
          extraction: null,
        },
      ],
    ])
  })

  it('hands the Thread over to another Provider with each earlier attachment’s path, inline by the new Provider’s rules', async () => {
    const pdf = await attach('report.pdf', PDF)
    const image = await attach('chart.png', PNG)
    const first = answered([pdf.id, image.id])

    sendWith(first, [], picked)
    sendWith(first, [], GPT)

    const inlinePng = {
      type: 'image',
      mediaType: 'image/png',
      path: keptPng('chart.png'),
    }

    expect(
      requests().map(request => ({
        resumed: request.session !== null,
        prompt: request.prompt.attachments,
        thread: request.thread.map(turn => turn.attachments),
      }))
    ).toMatchObject([
      {
        resumed: true,
        prompt: [],
        thread: [
          [
            {path: linkedPdf('report.pdf'), inline: {type: 'pdf'}},
            {path: linkedPng('chart.png'), inline: inlinePng},
          ],
        ],
      },
      {
        resumed: false,
        prompt: [],
        thread: [
          [
            {path: linkedPdf('report.pdf'), inline: null},
            {path: linkedPng('chart.png'), inline: inlinePng},
          ],
        ],
      },
    ])
  })

  it('sends the oldest image of a Thread past Claude’s 20 MiB by path only, and every image inline to ChatGPT', async () => {
    const old = await attach('old.png', LARGE_PNG)
    const recent = await attach('new.png', LARGE_PNG)
    const first = answered([old.id])

    sendWith(first, [recent.id], picked)
    sendWith(first, [recent.id], GPT)

    expect(
      requests().map(request =>
        request.thread
          .flatMap(turn => turn.attachments)
          .concat(request.prompt.attachments)
      )
    ).toMatchObject([
      [
        {
          name: 'old.png',
          path: expect.stringMatching(/[/\\]old\.png$/u),
          inline: null,
        },
        {name: 'new.png', inline: {type: 'image'}},
      ],
      [
        {name: 'old.png', inline: {type: 'image'}},
        {name: 'new.png', inline: {type: 'image'}},
      ],
    ])
  })
})

describe('stopping a Reply', () => {
  it('asks the host writing it to interrupt it', () => {
    const replyId = sendPrompt(null)

    turns.stop(treeId, replyId)

    expect(hostCommands).toEqual([{type: 'reply.stop', replyId}])
  })
})

describe('stopping every Reply in a Tree', () => {
  it('ends each one as stopped at once, saving its text, and asks its host to stop', () => {
    const replyId = sendPrompt(null)
    fromHost(replyId, {type: 'TEXT_DELTA', delta: 'Half an answer'})

    turns.stopAll(treeId)

    expect(saved(replyId)).toMatchObject({
      status: 'stopped',
      content: [{type: 'text', text: 'Half an answer'}],
    })
    expect(published.at(-1)).toEqual({
      type: 'RUN_FINISHED',
      treeId,
      replyId,
      status: 'stopped',
    })
    expect(hostCommands).toEqual([{type: 'reply.stop', replyId}])
  })

  it('tells no one they finished, and still tells of a Reply in another Tree', () => {
    const root = savedRoot()
    sendPrompt(root)

    const elsewhere = turns.sendPrompt({
      model: picked,
      treeId: createTrees(db).create(createdAt, '', DEFAULT_TREE_TOOLS).id,
      parentReplyId: null,
      text: 'Hi',
    })

    if (!elsewhere) throw new Error('The root Prompt was refused')

    finished = []
    turns.stopAll(treeId)

    turns.hostEvent('claude', {
      type: 'RUN_FINISHED',
      treeId: elsewhere.reply.treeId,
      replyId: elsewhere.reply.id,
      status: 'complete',
    })

    expect(finished.map(reply => reply.replyId)).toEqual([elsewhere.reply.id])
  })

  it('drops what their host sends after, and refuses an answer to their cards, sending and keeping nothing', () => {
    const first = savedRoot()
    const replyId = sendPrompt(first)
    fromHost(replyId, {
      type: 'APPROVAL_REQUESTED',
      approvalId: 'a1',
      action: {kind: 'command', command: 'ls'},
    })
    turns.stopAll(treeId)
    const count = published.length

    fromHost(replyId, {type: 'TEXT_DELTA', delta: 'Too late'})
    fromHost(replyId, {type: 'RUN_FINISHED', status: 'stopped'})

    expect(published).toHaveLength(count)
    expect(saved(replyId).content).toEqual([])

    hostCommands = []

    expect(answer(replyId, 'a1', 'always-allow')).toBe(false)
    expect(hostCommands).toEqual([])

    turns.sendPrompt({model: picked, treeId, parentReplyId: first, text: 'Or'})

    expect(sentGrants()).toEqual([[]])
  })

  it('ends them when their host can’t be reached', () => {
    const replyId = sendPrompt(null)
    hostReachable = false

    turns.stopAll(treeId)

    expect(saved(replyId).status).toBe('stopped')
  })
})

describe('retrying a Reply', () => {
  it('runs the root Prompt again in place, from nothing, in a new session, as a stream that can be stopped', () => {
    const replyId = sendPrompt(null)
    fromHost(replyId, {type: 'TEXT_DELTA', delta: 'H'})
    fromHost(replyId, {
      type: 'TOKENS',
      inputTokens: 3,
      outputTokens: 2,
      contextSize: 5,
    })
    fail(replyId)

    const reply = turns.retry(treeId, replyId)

    expect(reply).toMatchObject({
      id: replyId,
      status: 'streaming',
      content: [],
      contextSize: null,
      failure: null,
    })
    expect(saved(replyId)).toEqual(reply)
    expect(hostCommands).toEqual([
      {
        type: 'reply.start',
        request: {
          treeId,
          replyId,
          model: 'fake',
          systemPrompt: expect.stringContaining(`/trees/${treeId}`),
          prompt: {text: 'Hi', attachments: [], messageId: expect.any(String)},
          vendorProgram,
          workingCopy: `/trees/${treeId}`,
          session: null,
          thread: [],
          subagentIds: [],
          compactionSettings: {auto: true, threshold: null},
          systemPromptChanged: false,
          tools: DEFAULT_TREE_TOOLS,
          mcpServers: [],
          skills: [],
          skillRoots: [],
          permissionMode: 'full-access',
          hiddenFolders: ['/providers', '/tree-stores', attachmentsDir],
          treesFolder: '/trees',
          workingCopiesFolder: '/working-copies',
          attachmentFolders: {
            own: path.join(treeAttachmentsDir, treeId),
            all: treeAttachmentsDir,
          },
          grants: [],
        },
      },
    ])
    expect(turns.streaming()).toMatchObject([{replyId, content: []}])

    hostCommands = []
    turns.stop(treeId, replyId)

    expect(hostCommands).toEqual([{type: 'reply.stop', replyId}])
  })

  it('is refused when the Tree’s folder can’t be made, leaving the Reply failed', () => {
    const replyId = sendPrompt(null)
    fail(replyId)
    folderMade = false

    expect(() => turns.retry(treeId, replyId)).toThrow('ENOSPC')
    expect(saved(replyId).status).toBe('failed')
  })

  it('forgets where its Provider saved the failed attempt', () => {
    const replyId = sendPrompt(null)
    record(replyId)
    fail(replyId)
    turns.retry(treeId, replyId)
    stopUnrecorded(replyId)
    hostCommands = []

    turns.sendPrompt({
      model: picked,
      treeId,
      parentReplyId: replyId,
      text: 'On',
    })

    expect(sessionsStarted()).toEqual([null])
  })

  it('rewinds the Provider session to the Reply the Prompt answers', () => {
    const replyId = savedRoot()
    const failed = sendPrompt(replyId, 'And then?')
    fail(failed)

    turns.retry(treeId, failed)

    expect(sessionsStarted()).toEqual([
      {sessionId: 's1', messageId: 'm1', type: 'rewind'},
    ])
  })

  it('goes on without rewinding when the Reply answered was stopped before its Provider saved it', () => {
    const replyId = savedRoot()
    const cutShort = sendPrompt(replyId, 'And then?')
    stopUnrecorded(cutShort)
    const failed = sendPrompt(cutShort, 'Go on')
    fail(failed)

    turns.retry(treeId, failed)

    expect(sessionsStarted()).toEqual([
      {sessionId: 's1', messageId: 'm1', type: 'continue'},
    ])
  })

  it('cuts the session after the interrupted Reply’s Prompt and before the failed one’s, when both were recorded', () => {
    const replyId = savedRoot()
    const interrupted = sendPrompt(replyId, 'And then?')
    recordPrompt(interrupted, 'p-interrupted')
    turns.quitting()
    turns = launch()
    const failed = sendPrompt(interrupted, 'Go on')
    recordPrompt(failed, 'p-failed')
    fail(failed)

    turns.retry(treeId, failed)

    expect(sessionsStarted()).toEqual([
      {
        sessionId: 's1',
        messageId: 'm1',
        type: 'cut',
        keepThrough: 'p-interrupted',
        dropFrom: 'p-failed',
      },
    ])
  })

  it('cuts after the Prompt a Retry stored before the app quit, not the one of the attempt before, on a Retry below it and once the Turns below it are deleted', () => {
    const {retried, stored} = quitAfterRetryStored()
    const failed = sendPrompt(retried, 'Go on')
    recordPrompt(failed, 'p-failed')
    fail(failed)

    turns.retry(treeId, failed)

    expect(sessionsStarted()).toEqual([
      {
        sessionId: 's1',
        messageId: 'm1',
        type: 'cut',
        keepThrough: stored,
        dropFrom: 'p-failed',
      },
    ])

    recordPrompt(failed, 'p-retry')
    finish(failed)
    hostCommands = []
    turns.deletePrompt(treeId, promptOf(failed))

    expect(cutsAsked()).toMatchObject([
      {
        replyId: retried,
        session: {
          sessionId: 's1',
          messageId: 'm1',
          keepThrough: stored,
          dropFrom: 'p-retry',
        },
      },
    ])
  })

  it('cuts after the Reply before, when the interrupted Reply’s Prompt never reached the session', () => {
    const replyId = savedRoot()
    const interrupted = sendPrompt(replyId, 'And then?')
    turns.quitting()
    turns = launch()
    const failed = sendPrompt(interrupted, 'Go on')
    recordPrompt(failed, 'p-failed')
    fail(failed)

    turns.retry(treeId, failed)

    expect(sessionsStarted()).toEqual([
      {
        sessionId: 's1',
        messageId: 'm1',
        type: 'cut',
        keepThrough: 'm1',
        dropFrom: 'p-failed',
      },
    ])
  })

  it('cuts after the Reply before, when the Reply answered forked into a session it left once its sibling was deleted', () => {
    const replyId = savedRoot()
    const sibling = sendPrompt(replyId, 'One way')
    stopUnrecorded(sibling)
    const forked = sendPrompt(replyId, 'Another way')
    recordPrompt(forked, 'p-forked', 's-fork')
    stopUnrecorded(forked)
    turns.deletePrompt(treeId, promptOf(sibling))
    const failed = sendPrompt(forked, 'Go on')
    recordPrompt(failed, 'p-failed')
    fail(failed)

    turns.retry(treeId, failed)

    expect(sessionsStarted()).toEqual([
      {
        sessionId: 's1',
        messageId: 'm1',
        type: 'cut',
        keepThrough: 'm1',
        dropFrom: 'p-failed',
      },
    ])
  })

  it('still cuts before the failed attempt’s Prompt when the last Retry failed before cutting', () => {
    const replyId = savedRoot()
    const interrupted = sendPrompt(replyId, 'And then?')
    recordPrompt(interrupted, 'p-interrupted')
    turns.quitting()
    turns = launch()
    const failed = sendPrompt(interrupted, 'Go on')
    recordPrompt(failed, 'p-failed')
    fail(failed)
    turns.retry(treeId, failed)
    fail(failed)
    hostCommands = []

    turns.retry(treeId, failed)

    expect(sessionsStarted()).toEqual([
      {
        sessionId: 's1',
        messageId: 'm1',
        type: 'cut',
        keepThrough: 'p-interrupted',
        dropFrom: 'p-failed',
      },
    ])
  })

  it('cuts only after the interrupted Reply’s Prompt once the Provider dropped the failed attempt’s', () => {
    const replyId = savedRoot()
    const interrupted = sendPrompt(replyId, 'And then?')
    recordPrompt(interrupted, 'p-interrupted')
    turns.quitting()
    turns = launch()
    const failed = sendPrompt(interrupted, 'Go on')
    recordPrompt(failed, 'p-failed')
    fail(failed)
    turns.retry(treeId, failed)
    turns.hostPromptDropped('claude', {
      type: 'PROMPT_DROPPED',
      treeId,
      replyId: failed,
    })
    fail(failed)
    hostCommands = []

    turns.retry(treeId, failed)

    expect(sessionsStarted()).toEqual([
      {
        sessionId: 's1',
        messageId: 'm1',
        type: 'cut',
        keepThrough: 'p-interrupted',
        dropFrom: null,
      },
    ])
  })

  it('forks again, without rewinding, when the Prompt started a Branch, as does a Prompt sent in its place, which keeps the Branch', () => {
    const replyId = savedRoot()
    const branch = sendPrompt(replyId, 'A')
    const failed = sendPrompt(replyId, 'B')
    const promptId = promptOf(failed)
    fail(failed)

    turns.retry(treeId, failed)

    expect(sessionsStarted()).toEqual([
      {sessionId: 's1', messageId: 'm1', type: 'fork'},
    ])

    fail(failed)
    hostCommands = []
    const sent = sendInstead(replyId)

    expect(sent.removed).toEqual({promptIds: [promptId], replyIds: [failed]})
    expect(savedReplyIds()).toEqual([replyId, branch, sent.reply.id].toSorted())
    expect(sessionsStarted()).toEqual([
      {sessionId: 's1', messageId: 'm1', type: 'fork'},
    ])
  })

  it.each([
    ['finished', (replyId: string) => finish(replyId)],
    ['is still streaming', () => undefined],
  ])('is refused for a Reply that %s', (_case, setUp) => {
    const replyId = sendPrompt(null)
    setUp(replyId)

    expect(() => turns.retry(treeId, replyId)).toThrow(
      'Only a Reply that failed can be retried.'
    )
    expect(hostCommands).toEqual([])
  })

  it('is refused, leaving the Reply as it is, when its Provider isn’t ready', () => {
    const replyId = sendPrompt(null)
    fromHost(replyId, {type: 'TEXT_DELTA', delta: 'H'})
    fail(replyId)
    hostReady = false

    expect(() => turns.retry(treeId, replyId)).toThrow(
      'Connect Claude to retry.'
    )
    expect(saved(replyId)).toMatchObject({
      status: 'failed',
      content: [{type: 'text', text: 'H'}],
      failure: {code: 'host-crashed'},
    })
  })

  it('is refused, leaving the Reply as it is, while its Provider’s program won’t start', () => {
    const replyId = sendPrompt(null)
    fail(replyId)
    claudeWontStart = true

    expect(() => turns.retry(treeId, replyId)).toThrow(
      'Download Claude again to retry.'
    )
    expect(saved(replyId).status).toBe('failed')
  })

  it('is refused, leaving the Reply as it is, while its Provider is signed out', () => {
    const replyId = sendPrompt(null)
    fail(replyId)
    claudeSignedOut = true

    expect(() => turns.retry(treeId, replyId)).toThrow(
      'Sign in to Claude again to retry.'
    )
    expect(saved(replyId)).toMatchObject({
      status: 'failed',
      failure: {code: 'host-crashed'},
    })
  })
})

function attemptFailedBelow(parentReplyId: string, sessionId = 's1') {
  const failed = sendPrompt(parentReplyId, 'And then?')
  recordPrompt(failed, 'p-failed', sessionId)
  fail(failed)
  hostsSentTo = []

  return failed
}

function fromCodex(replyId: string, event: Without<ReplyEvent>) {
  turns.hostEvent('chatgpt', {...event, treeId, replyId})
}

function savedOnCodex(replyId: string, messageId: string) {
  turns.hostRecorded('chatgpt', {
    type: 'REPLY_RECORDED',
    treeId,
    replyId,
    model: 'gpt-6-sol',
    session: {sessionId: 'thread-1', messageId},
  })
  fromCodex(replyId, {type: 'RUN_FINISHED', status: 'complete'})
}

describe('retrying a Reply with another Model', () => {
  const GPT = {provider: 'chatgpt', model: 'gpt-6-sol'} as const

  beforeEach(() => {
    chatgptConnected = true
    listedModels = {
      claude: [listed('claude-haiku-5-5', 'Haiku 5.5')],
      chatgpt: [listed('gpt-6-sol', 'GPT-6 Sol')],
    }
  })

  function sendOnCodex(parentReplyId: string) {
    hostCommands = []

    return turns.sendPrompt({model: GPT, treeId, parentReplyId, text: 'On'})
  }

  it('runs again in place on the other Provider’s Model, with no session and the Thread up to the Reply above, and the Thread goes on there', () => {
    const failed = attemptFailedBelow(savedRoot())

    const reply = turns.retry(treeId, failed, GPT)

    expect(reply).toMatchObject({
      id: failed,
      provider: 'chatgpt',
      model: 'gpt-6-sol',
      status: 'streaming',
    })
    expect(hostsSentTo).toEqual(['chatgpt'])
    expect(requests()).toMatchObject([
      {
        replyId: failed,
        model: 'gpt-6-sol',
        prompt: {text: 'And then?'},
        session: null,
        thread: [{prompt: 'Hi', label: '[Reply written by Haiku 5.5]'}],
      },
    ])
    expect(published).toContainEqual({type: 'LAST_MODEL_CHANGED', model: GPT})

    savedOnCodex(failed, 'turn-1')
    sendOnCodex(failed)

    expect(sessionsStarted()).toEqual([
      {type: 'continue', sessionId: 'thread-1', messageId: 'turn-1'},
    ])
  })

  it('is refused, leaving the Reply failed, when the other Provider isn’t connected', () => {
    const failed = attemptFailedBelow(savedRoot())
    chatgptConnected = false

    expect(() => turns.retry(treeId, failed, GPT)).toThrow(
      'Connect ChatGPT to retry.'
    )
    expect(saved(failed)).toMatchObject({status: 'failed', provider: 'claude'})
  })

  it('rewinds its own Provider’s session for another Model there, and keeps that Model', () => {
    const failed = attemptFailedBelow(savedRoot())

    turns.retry(treeId, failed, HAIKU)

    expect(requests()).toMatchObject([
      {
        model: 'claude-haiku-5-5',
        session: {type: 'rewind', sessionId: 's1', messageId: 'm1'},
      },
    ])
    expect(saved(failed).model).toBe('claude-haiku-5-5')
  })

  it('goes on in the other Provider’s session, as its own Replies, when the Reply above is there', () => {
    const root = turns.sendPrompt({
      model: GPT,
      treeId,
      parentReplyId: null,
      text: 'Hi',
    })

    if (!root) throw new Error('Nothing was sent')

    savedOnCodex(root.reply.id, 'turn-1')
    const failed = attemptFailedBelow(root.reply.id, 's2')
    hostCommands = []

    turns.retry(treeId, failed, GPT)

    expect(requests()).toMatchObject([
      {
        session: {type: 'rewind', sessionId: 'thread-1', messageId: 'turn-1'},
        thread: [{prompt: 'Hi', label: null}],
      },
    ])
  })

  it('leaves the failed attempt’s session behind, so a Prompt below the retried Reply that was stopped before it saved goes on from the Reply above', () => {
    const root = turns.sendPrompt({
      model: GPT,
      treeId,
      parentReplyId: null,
      text: 'Hi',
    })

    if (!root) throw new Error('Nothing was sent')

    savedOnCodex(root.reply.id, 'turn-1')
    const failed = attemptFailedBelow(root.reply.id, 's2')
    storeEntries(['p-failed'], 's2')
    turns.retry(treeId, failed, GPT)
    fromCodex(failed, {type: 'RUN_FINISHED', status: 'stopped'})

    sendOnCodex(failed)

    expect(sessionsStarted()).toEqual([
      {type: 'continue', sessionId: 'thread-1', messageId: 'turn-1'},
    ])
  })

  it('cuts the failed attempt’s Prompt from its own Provider’s session once the retried Reply is deleted and the Thread goes on from the Reply above there', () => {
    const root = savedRoot()
    const failed = attemptFailedBelow(root)
    turns.retry(treeId, failed, GPT)
    savedOnCodex(failed, 'turn-1')
    turns.deletePrompt(treeId, promptOf(failed))
    hostCommands = []

    turns.sendPrompt({model: picked, treeId, parentReplyId: root, text: 'On'})

    expect(sessionsStarted()).toEqual([
      {
        type: 'cut',
        sessionId: 's1',
        messageId: 'm1',
        keepThrough: 'm1',
        dropFrom: 'p-failed',
      },
    ])
  })
})

function savedAt(
  parentReplyId: string,
  messageId: string,
  sessionId = 's1',
  boundaryId?: string
) {
  const replyId = sendPrompt(parentReplyId, `Prompt ${messageId}`)
  recordPrompt(replyId, `p-${messageId}`, sessionId)

  if (boundaryId !== undefined) compact(replyId, boundaryId)

  turns.hostRecorded('claude', {
    type: 'REPLY_RECORDED',
    treeId,
    replyId,
    model: 'claude-haiku-5-5',
    session: {sessionId, messageId},
  })
  finish(replyId)

  return replyId
}

function promptOf(replyId: string) {
  return saved(replyId).promptId
}

function cutsAsked() {
  return hostCommands.filter(command => command.type === 'session.cut')
}

const cutAtFirst = {
  sessionId: 's1',
  messageId: 'm1',
  type: 'cut',
  keepThrough: 'm1',
  dropFrom: 'p-m2',
}

function deletedMidThread() {
  const first = savedRoot()
  const second = savedAt(first, 'm2')
  savedAt(second, 'm3')
  hostCommands = []
  turns.deletePrompt(treeId, promptOf(second))

  return first
}

function withSubagents(
  parentReplyId: string | null,
  subagentIds: string[],
  parents: Record<string, string> = {},
  status: 'complete' | 'failed' = 'complete'
) {
  chatgptConnected = true

  const sent = turns.sendPrompt({
    model: {provider: 'chatgpt', model: 'gpt-6-sol'},
    treeId,
    parentReplyId,
    text: 'Split it up',
  })

  if (!sent) throw new Error('The Reply it answers is gone')

  const replyId = sent.reply.id
  const event = {treeId, replyId}

  for (const subagentId of subagentIds) {
    turns.hostEvent('chatgpt', {
      ...event,
      type: 'SUBAGENT_STARTED',
      subagentId,
      parentSubagentId: parents[subagentId],
      task: null,
      model: null,
    })
  }

  turns.hostEvent(
    'chatgpt',
    status === 'complete'
      ? {...event, type: 'RUN_FINISHED', status}
      : {
          ...event,
          type: 'RUN_FINISHED',
          status,
          failure: {code: 'host-crashed', message: 'Codex stopped.'},
        }
  )
  hostCommands = []

  return replyId
}

function codexSessions() {
  return createSessions(db, () => undefined)
}

function saveCodexFiles(sessionId: string) {
  codexSessions().handle('chatgpt', {
    op: 'save-files',
    projectKey: 'codex',
    sessionId,
    files: [{path: `rollout-${sessionId}.jsonl`, base64: 'e30K'}],
  })
}

function hasCodexFiles(sessionId: string) {
  const files = codexSessions().handle('chatgpt', {
    op: 'load-files',
    projectKey: 'codex',
    sessionId,
  })

  return Array.isArray(files) && files.length > 0
}

describe('deleting a Prompt', () => {
  it('deletes it and every Turn below it, Branches too, and nothing else', () => {
    const first = savedRoot()
    const second = savedAt(first, 'm2')
    const third = savedAt(second, 'm3')
    const branch = savedAt(second, 'm-b', 's-b')
    const below = [second, third, branch]
    const promptIds = below.map(promptOf).toSorted()

    const deleted = turns.deletePrompt(treeId, promptOf(second))

    expect(deleted?.promptIds.toSorted()).toEqual(promptIds)
    expect(deleted?.replyIds.toSorted()).toEqual(below.toSorted())
    expect(turns.list(treeId)).toMatchObject({
      prompts: [{id: promptOf(first)}],
      replies: [{id: first}],
    })
  })

  it('deletes the saved sessions of the Subagents of every Reply below it, Branches and nested ones too, and no other session', () => {
    const root = withSubagents(null, ['kept'])
    const second = withSubagents(root, ['a1', 'a2'], {a2: 'a1'})
    withSubagents(second, ['a3'])
    withSubagents(second, ['b1'])
    const sessions = ['kept', 'a1', 'a2', 'a3', 'b1', 'thread-1']
    sessions.forEach(saveCodexFiles)

    turns.deletePrompt(treeId, promptOf(second))

    expect(sessions.filter(hasCodexFiles)).toEqual(['kept', 'thread-1'])
  })

  it('deletes the root Prompt, after which the Tree takes a new one', () => {
    const first = savedRoot()
    const rootPromptId = promptOf(first)

    expect(turns.deletePrompt(treeId, rootPromptId)).toEqual({
      promptIds: [rootPromptId],
      replyIds: [first],
    })
    expect(turns.list(treeId)).toEqual({prompts: [], replies: []})
    expect(
      turns.sendPrompt({
        model: picked,
        treeId,
        parentReplyId: null,
        text: 'Anew',
      })
    ).not.toBeNull()
  })

  it('is refused while a Reply below it streams, deleting nothing', () => {
    const first = savedRoot()
    const second = savedAt(first, 'm2')
    const streaming = sendPrompt(second)

    expect(() => turns.deletePrompt(treeId, promptOf(second))).toThrow(
      'Wait for the Replies below to finish, or stop them, before deleting.'
    )
    expect(
      turns
        .list(treeId)
        .replies.map(reply => reply.id)
        .toSorted()
    ).toEqual([first, second, streaming].toSorted())
  })

  it('asks the host to cut the Provider session back to the Reply it answers', () => {
    const first = deletedMidThread()

    expect(cutsAsked()).toEqual([
      {
        type: 'session.cut',
        treeId,
        replyId: first,
        session: cutAtFirst,
        subagentIds: [],
        vendorProgram,
      },
    ])
  })

  it('sends the cut the Subagents of the Thread it keeps on the cut’s Provider, nested ones too, so a resume for it can reach them', () => {
    const claudeRoot = sendPrompt(null)
    fromHost(claudeRoot, {
      type: 'SUBAGENT_STARTED',
      subagentId: 'c1',
      task: null,
      model: null,
    })
    record(claudeRoot)
    finish(claudeRoot)

    function recordedWithSubagents(
      parentReplyId: string,
      subagentIds: string[],
      messageId: string,
      parents: Record<string, string> = {}
    ) {
      const replyId = withSubagents(parentReplyId, subagentIds, parents)

      turns.hostPromptRecorded('chatgpt', {
        type: 'PROMPT_RECORDED',
        treeId,
        replyId,
        session: {sessionId: 't1', messageId: `p-${messageId}`},
      })
      turns.hostRecorded('chatgpt', {
        type: 'REPLY_RECORDED',
        treeId,
        replyId,
        model: 'gpt-6-sol',
        session: {sessionId: 't1', messageId},
      })

      return replyId
    }

    const first = recordedWithSubagents(claudeRoot, ['a1', 'a2'], 'm1', {
      a2: 'a1',
    })

    const second = recordedWithSubagents(first, ['b1'], 'm2')
    recordedWithSubagents(second, ['b2'], 'm3')
    hostCommands = []

    turns.deletePrompt(treeId, promptOf(second))

    expect(cutsAsked().map(command => command.subagentIds)).toEqual([
      ['a1', 'a2'],
    ])
  })

  it('continues from that Reply once the host has cut', () => {
    const first = deletedMidThread()
    turns.hostSessionCut('claude', {
      type: 'SESSION_CUT',
      treeId,
      replyId: first,
      dropFrom: 'p-m2',
    })
    hostCommands = []

    turns.sendPrompt({
      model: picked,
      treeId,
      parentReplyId: first,
      text: 'Again',
    })

    expect(sessionsStarted()).toEqual([
      {sessionId: 's1', messageId: 'm1', type: 'continue'},
    ])
  })

  it('still cuts with the next Prompt when the host couldn’t be reached', () => {
    const first = savedRoot()
    const second = savedAt(first, 'm2')
    hostReachable = false
    turns.deletePrompt(treeId, promptOf(second))
    hostReachable = true

    turns.sendPrompt({
      model: picked,
      treeId,
      parentReplyId: first,
      text: 'Again',
    })

    expect(sessionsStarted()).toEqual([cutAtFirst])
  })

  it('asks for no cut while the host isn’t ready, and cuts with the next Prompt', () => {
    const first = savedRoot()
    const second = savedAt(first, 'm2')
    hostReady = false

    turns.deletePrompt(treeId, promptOf(second))

    expect(cutsAsked()).toEqual([])

    hostReady = true
    turns.sendPrompt({
      model: picked,
      treeId,
      parentReplyId: first,
      text: 'Again',
    })

    expect(sessionsStarted()).toEqual([cutAtFirst])
  })

  it('keeps cutting after a Branch’s Prompt went into a forked session', () => {
    const first = deletedMidThread()
    const unsent = sendInstead(first).reply.id

    expect(sessionsStarted()).toEqual([cutAtFirst])

    const branch = sendPrompt(first, 'Or instead?')
    fail(unsent)
    recordPrompt(branch, 'p-branch', 's-fork')
    finish(branch)
    turns.deletePrompt(treeId, promptOf(branch))

    turns.retry(treeId, unsent)

    expect(sessionsStarted()).toEqual([cutAtFirst])
  })

  it('stops cutting once the next Reply’s Prompt is in the session', () => {
    const first = deletedMidThread()
    const next = sendPrompt(first, 'Again')
    recordPrompt(next, 'p-next')
    fail(next)

    turns.retry(treeId, next)

    expect(sessionsStarted()).toEqual([
      {sessionId: 's1', messageId: 'm1', type: 'rewind'},
    ])
  })

  it('stops cutting once the Provider dropped the deleted Turns for the next Reply', () => {
    const first = deletedMidThread()
    const next = sendPrompt(first, 'Again')
    turns.hostPromptDropped('claude', {
      type: 'PROMPT_DROPPED',
      treeId,
      replyId: next,
    })
    fail(next)

    turns.retry(treeId, next)

    expect(sessionsStarted()).toEqual([
      {sessionId: 's1', messageId: 'm1', type: 'rewind'},
    ])
  })

  it('keeps cutting after the host cut a drop the Tree has since moved past', () => {
    const first = deletedMidThread()
    const next = savedAt(first, 'm-next')
    turns.deletePrompt(treeId, promptOf(next))
    turns.hostSessionCut('claude', {
      type: 'SESSION_CUT',
      treeId,
      replyId: first,
      dropFrom: 'p-m2',
    })
    hostCommands = []

    turns.sendPrompt({
      model: picked,
      treeId,
      parentReplyId: first,
      text: 'Again',
    })

    expect(sessionsStarted()).toEqual([{...cutAtFirst, dropFrom: 'p-m-next'}])
  })

  it('asks for no cut when the deleted Prompt started a Branch in a session of its own', () => {
    const first = savedRoot()
    savedAt(first, 'm2')
    const branch = savedAt(first, 'm-b', 's-b')
    hostCommands = []

    turns.deletePrompt(treeId, promptOf(branch))

    expect(cutsAsked()).toEqual([])
  })

  it('cuts from the first Prompt below that went on in the session, when the deleted one’s never reached it', () => {
    const first = savedRoot()
    const stopped = sendPrompt(first, 'And then?')
    stopUnrecorded(stopped)
    savedAt(stopped, 'm-below')
    hostCommands = []

    turns.deletePrompt(treeId, promptOf(stopped))

    expect(cutsAsked()).toMatchObject([
      {replyId: first, session: {...cutAtFirst, dropFrom: 'p-m-below'}},
    ])
  })

  it('cuts after a stopped Reply’s own Prompt when its Provider never saved it', () => {
    const first = savedRoot()
    const stopped = sendPrompt(first, 'And then?')
    recordPrompt(stopped, 'p-stopped')
    stopUnrecorded(stopped)
    const below = sendPrompt(stopped, 'Go on')
    recordPrompt(below, 'p-below')
    finish(below)

    turns.deletePrompt(treeId, promptOf(below))

    expect(cutsAsked()).toMatchObject([
      {
        replyId: stopped,
        session: {
          sessionId: 's1',
          messageId: 'm1',
          keepThrough: 'p-stopped',
          dropFrom: 'p-below',
        },
      },
    ])
  })
})

function failedAt(parentReplyId: string | null, sessionId = 's1') {
  const replyId = sendPrompt(parentReplyId, 'Failing')
  recordPrompt(replyId, 'p-failed', sessionId)
  turns.hostRecorded('claude', {
    type: 'REPLY_RECORDED',
    treeId,
    replyId,
    model: 'claude-haiku-5-5',
    session: {sessionId, messageId: 'm-failed'},
  })
  fail(replyId)
  hostCommands = []

  return {replyId, promptId: promptOf(replyId)}
}

function savedReplyIds() {
  return turns
    .list(treeId)
    .replies.map(reply => reply.id)
    .toSorted()
}

function sendInstead(parentReplyId: string | null) {
  const sent = turns.sendPrompt({
    model: picked,
    treeId,
    parentReplyId,
    text: 'Instead',
  })

  if (!sent) throw new Error('The Reply it answers is gone')

  return sent
}

describe('sending a Prompt where one failed', () => {
  it('takes the failed Prompt’s place, rewinding the session as a Retry would so the Reply above doesn’t fork', () => {
    const first = savedRoot()
    const failed = failedAt(first)

    const sent = sendInstead(first)

    expect(sent.removed).toEqual({
      promptIds: [failed.promptId],
      replyIds: [failed.replyId],
    })
    expect(savedReplyIds()).toEqual([first, sent.reply.id].toSorted())
    expect(sessionsStarted()).toEqual([
      {sessionId: 's1', messageId: 'm1', type: 'rewind'},
    ])
  })

  it('makes the new Prompt the root in place of a failed one, in a new session, keeping the Tree and its settings', () => {
    const trees = createTrees(db)
    trees.rename(treeId, 'Lisbon')
    const failed = failedAt(null)

    const sent = sendInstead(null)

    expect(sent.removed).toEqual({
      promptIds: [failed.promptId],
      replyIds: [failed.replyId],
    })
    expect(turns.list(treeId)).toEqual({
      prompts: [sent.prompt],
      replies: [sent.reply],
    })
    expect(sessionsStarted()).toEqual([null])
    expect(trees.list()).toMatchObject([
      {id: treeId, title: 'Lisbon', firstLine: 'Instead'},
    ])
  })

  it('deletes the saved sessions of the failed Reply’s Subagents, and of none it keeps', () => {
    const first = withSubagents(null, ['kept'])
    withSubagents(first, ['f1'], {}, 'failed')
    const sessions = ['kept', 'f1']
    sessions.forEach(saveCodexFiles)

    sendInstead(first)

    expect(sessions.filter(hasCodexFiles)).toEqual(['kept'])
  })

  it('removes nothing where no Prompt failed, with failed ones elsewhere', () => {
    const elsewhere = inAnotherTree()
    const first = savedRoot()
    const done = savedAt(first, 'm2')
    const failedBelow = failedAt(done)

    const sent = sendInstead(first)

    expect(sent.removed).toEqual({promptIds: [], replyIds: []})
    expect(savedReplyIds()).toEqual(
      [first, done, failedBelow.replyId, sent.reply.id].toSorted()
    )
    expect(turns.list(elsewhere.prompt.treeId).prompts).toEqual([
      elsewhere.prompt,
    ])
  })

  it('still drops the failed attempt when the new Prompt fails before reaching the session', () => {
    const first = savedRoot()
    const interrupted = sendPrompt(first, 'And then?')
    recordPrompt(interrupted, 'p-interrupted')
    turns.quitting()
    turns = launch()
    failedAt(interrupted)
    const next = sendInstead(interrupted).reply.id
    fail(next)

    turns.retry(treeId, next)

    const cut = {
      sessionId: 's1',
      messageId: 'm1',
      type: 'cut',
      keepThrough: 'p-interrupted',
      dropFrom: 'p-failed',
    }

    expect(sessionsStarted()).toEqual([cut, cut])
  })
})

function answer(replyId: string, approvalId: string, reply: ApprovalAnswer) {
  return turns.answerApproval({treeId, replyId, approvalId, answer: reply})
}

function sentGrants() {
  return hostCommands.flatMap(command =>
    command.type === 'reply.start' ? [command.request.grants] : []
  )
}

describe('approvals', () => {
  const write: ApprovalAction = {
    kind: 'edit',
    paths: ['/trees/t/notes.md'],
    inTreeFiles: true,
  }

  function ask(replyId: string, approvalId: string, action = write) {
    fromHost(replyId, {type: 'APPROVAL_REQUESTED', approvalId, action})
  }

  it('runs each Reply under the Permission mode of the moment it starts', () => {
    permissionMode = 'supervised'

    const sent = turns.sendPrompt({
      model: picked,
      treeId,
      parentReplyId: null,
      text: 'Hi',
    })

    if (!sent) throw new Error('Nothing was sent')

    fail(sent.reply.id)
    permissionMode = 'full-access'
    turns.retry(treeId, sent.reply.id)

    expect(
      hostCommands.flatMap(command =>
        command.type === 'reply.start' ? [command.request.permissionMode] : []
      )
    ).toEqual(['supervised', 'full-access'])
  })

  it('sends an answer to the host that asked, and keeps nothing for Allow once or Deny', () => {
    chatgptConnected = true

    const sent = turns.sendPrompt({
      model: {provider: 'chatgpt', model: 'gpt'},
      treeId,
      parentReplyId: null,
      text: 'Hi',
    })

    if (!sent) throw new Error('Nothing was sent')

    const replyId = sent.reply.id
    hostCommands = []
    hostsSentTo = []
    turns.hostEvent('chatgpt', {
      type: 'APPROVAL_REQUESTED',
      treeId,
      replyId,
      approvalId: 'a1',
      action: write,
    })
    turns.hostEvent('chatgpt', {
      type: 'APPROVAL_REQUESTED',
      treeId,
      replyId,
      approvalId: 'a2',
      action: {kind: 'command', command: 'ls'},
    })

    expect(answer(replyId, 'a1', 'allow-once')).toBe(true)
    expect(answer(replyId, 'a2', 'deny')).toBe(true)
    expect(hostCommands).toEqual([
      {type: 'approval.answer', approvalId: 'a1', answer: 'allow-once'},
      {type: 'approval.answer', approvalId: 'a2', answer: 'deny'},
    ])
    expect(hostsSentTo).toEqual(['chatgpt', 'chatgpt'])

    hostCommands = []
    turns.hostEvent('chatgpt', {
      type: 'RUN_FINISHED',
      treeId,
      replyId,
      status: 'failed',
      failure: {code: 'host-crashed', message: 'ChatGPT stopped unexpectedly.'},
    })
    turns.retry(treeId, replyId)

    expect(sentGrants()).toEqual([[]])
  })

  it('keeps Always allow for the Tree, so every later Reply on any of its Branches carries it, and no other Tree’s', () => {
    const first = savedRoot()
    const asking = sendPrompt(first, 'Write it')
    ask(asking, 'a1')
    ask(asking, 'a2', {kind: 'command', command: 'ls'})

    expect(answer(asking, 'a1', 'always-allow')).toBe(true)
    expect(answer(asking, 'a2', 'always-allow')).toBe(true)
    expect(hostCommands).toEqual([
      {type: 'approval.answer', approvalId: 'a1', answer: 'always-allow'},
      {type: 'approval.answer', approvalId: 'a2', answer: 'always-allow'},
    ])

    finish(asking)
    hostCommands = []
    turns.sendPrompt({model: picked, treeId, parentReplyId: asking, text: 'On'})
    turns.sendPrompt({model: picked, treeId, parentReplyId: first, text: 'Or'})
    turns.sendPrompt({
      model: picked,
      treeId: createTrees(db).create(createdAt, '', DEFAULT_TREE_TOOLS).id,
      parentReplyId: null,
      text: 'Elsewhere',
    })

    const granted = [{kind: 'edits-in-tree'}, {kind: 'command', command: 'ls'}]

    expect(sentGrants()).toEqual([granted, granted, []])
  })

  it.each([
    ['it never asked', () => undefined],
    ['in another Tree', () => (treeId = crypto.randomUUID())],
  ])('refuses a card %s, sending and keeping nothing', (_case, setUp) => {
    const home = treeId
    const first = savedRoot()
    const replyId = sendPrompt(first)
    ask(replyId, _case === 'it never asked' ? 'a0' : 'a1')
    setUp()
    hostCommands = []

    expect(answer(replyId, 'a1', 'always-allow')).toBe(false)
    expect(hostCommands).toEqual([])

    turns.sendPrompt({
      model: picked,
      treeId: home,
      parentReplyId: first,
      text: 'Or',
    })

    expect(sentGrants()).toEqual([[]])
  })

  it('lists the cards still waiting, for a window that opens while they wait, and refuses an answer to the rest, sending and keeping nothing', () => {
    const root = savedRoot()
    const waiting = sendPrompt(root)
    const answered = sendPrompt(root)
    const ended = sendPrompt(root)
    const failed = sendPrompt(root)
    ask(waiting, 'a1')
    ask(answered, 'a2')
    ask(ended, 'a3')
    ask(failed, 'a4')
    fromHost(answered, {
      type: 'APPROVAL_RESOLVED',
      approvalId: 'a2',
      answer: 'allow-once',
    })
    finish(ended)
    fail(failed)

    expect(turns.waitingApprovals()).toEqual([
      {
        type: 'APPROVAL_REQUESTED',
        treeId,
        replyId: waiting,
        approvalId: 'a1',
        action: write,
      },
    ])

    hostCommands = []

    expect(answer(answered, 'a2', 'always-allow')).toBe(false)
    expect(answer(ended, 'a3', 'always-allow')).toBe(false)
    expect(answer(failed, 'a4', 'always-allow')).toBe(false)
    expect(hostCommands).toEqual([])

    turns.sendPrompt({model: picked, treeId, parentReplyId: root, text: 'Or'})

    expect(sentGrants()).toEqual([[]])
  })

  it('answers through a host that can no longer be reached as stopping does: by throwing', () => {
    const replyId = sendPrompt(null)
    ask(replyId, 'a1')
    hostReachable = false

    expect(() => answer(replyId, 'a1', 'allow-once')).toThrow(
      'The claude host is not running.'
    )
  })
})
