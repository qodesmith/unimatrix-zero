import type {Command} from '@uz/contract/commands'
import type {AppEvent} from '@uz/contract/events'
import type {HostCommand} from '@uz/contract/host'
import type {
  McpImportResult,
  McpServerConfig,
  McpTransport,
} from '@uz/contract/mcp-servers'
import type {ProviderId} from '@uz/contract/providers'
import type {TreeTools} from '@uz/contract/tools'

import {createAdminAsks} from '#modules/admin-asks/main'
import {createAttachments} from '#modules/attachments/main'
import {createConnections} from '#modules/connections/main'
import {openDatabase} from '#modules/database/main'
import {createLayout} from '#modules/layout/main'
import {createMcp, createMcpServers} from '#modules/mcp-servers/main'
import {createSettings} from '#modules/settings/main'
import {createSkills} from '#modules/skills/main'
import {createSystemPrompts} from '#modules/system-prompts/main'
import {createTreeRows, createTrees} from '#modules/trees/main'
import {createTurns} from '#modules/turns/main'
import {
  AttachmentAddResult,
  PromptSendResult,
  TreeListResult,
  TreeTurnsResult,
} from '@uz/contract/commands'
import {DEFAULT_LAYOUT} from '@uz/contract/layout'
import {McpServerLibrarySchema} from '@uz/contract/mcp-servers'
import {
  PluginEntrySchema,
  SkillClashSchema,
  SkillFolderEntrySchema,
  SkillLibrarySchema,
} from '@uz/contract/skills'
import {PRESETS, SystemPromptEntrySchema} from '@uz/contract/system-prompts'
import {DEFAULT_TREE_TOOLS} from '@uz/contract/tools'
import {TREE_TITLE_MAX_LENGTH, TreeSchema} from '@uz/contract/trees'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'
import {z} from 'zod'

import {dispatchCommand} from './main'

const migrationsFolder = path.resolve(import.meta.dirname, '../../../drizzle')
const trusted = {isTopLevelAppFrame: true}
const picked = {provider: 'claude', model: 'fake'} as const

let clock: Date

function now() {
  return clock
}

let published: AppEvent[]
let windowsOpen: boolean
let hostCommands: HostCommand[]
let hostReachable: boolean
let loaded: string[]
let deps: Parameters<typeof dispatchCommand>[2]
let attachmentsDir: string

let treeHasFiles: boolean
let downloadsAgain: number
let linkOutcome: 'linked' | 'canceled' | 'not-empty'
let linkRequests: unknown[]
let shownFiles: unknown[]
let unwatchedTrees: string[]
let mcpSignIns: {provider: ProviderId; server: McpServerConfig}[]
let mcpSignInsCanceled: {provider: ProviderId; serverId: string}[]
let mcpChecks: {provider: ProviderId; serverIds: string[]}[]
let readyProviders: ProviderId[]
let mcp: ReturnType<typeof createMcp>
let imported: McpImportResult
let pickedFolder: string | null
let pickerLabels: string[]

beforeEach(async () => {
  mcpSignIns = []
  mcpSignInsCanceled = []
  mcpChecks = []
  readyProviders = ['claude', 'chatgpt']
  imported = {servers: [], dropped: [], file: null}
  pickedFolder = null
  pickerLabels = []
  treeHasFiles = false
  linkOutcome = 'canceled'
  linkRequests = []
  shownFiles = []
  unwatchedTrees = []
  downloadsAgain = 0
  const db = openDatabase({file: ':memory:', migrationsFolder})
  attachmentsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-commands-'))
  clock = new Date('2026-10-19T12:00:00.000Z')
  published = []
  windowsOpen = true
  hostCommands = []
  hostReachable = true
  loaded = []

  function publish(event: AppEvent) {
    if (windowsOpen) published.push(event)

    return windowsOpen
  }

  function sendToHost(_provider: string, command: HostCommand) {
    if (!hostReachable) throw new Error('The claude host is not running.')

    hostCommands.push(command)
  }

  const trees = createTrees(db)

  const environment = Promise.resolve({PATH: attachmentsDir})

  mcp = createMcp({
    db,
    publish,
    home: attachmentsDir,
    environment,
    platform: process.platform,
    vendorProgramFor: () => ({program: null, configDir: '/claude'}),
    signIn: async (provider, {server}) => {
      mcpSignIns.push({provider, server})
    },
    cancelSignIn: (provider, serverId) => {
      mcpSignInsCanceled.push({provider, serverId})
    },
    readyProviders: () => readyProviders,
    checkStatus: (provider, {servers}) => {
      if (!hostReachable) throw new Error('The claude host is not running.')

      mcpChecks.push({provider, serverIds: servers.map(server => server.id)})
    },
  })
  const rows = createTreeRows(trees, publish)
  const settings = createSettings(db)

  const skills = createSkills({
    db,
    home: attachmentsDir,
    environment,
    pickFolder: async label => {
      pickerLabels.push(label)

      return pickedFolder
    },
    publish,
    mcp,
    onTreeChanged: rows.turnsChanged,
    now,
  })

  deps = {
    now,
    trees,
    adminAsks: createAdminAsks({publish, newId: () => crypto.randomUUID()}),
    turns: createTurns({
      db,
      publish,
      hosts: {
        ready: provider => provider === 'claude',
        send: sendToHost,
      },
      vendorProgramFor: () => ({program: null, configDir: '/claude'}),
      workingCopyFor: ({treeId: id}) => ({
        id,
        folder: `/trees/${id}`,
        ready: {
          notes: {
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
          },
          userEdit: [],
        },
      }),
      onRepliesDeleted: () => undefined,
      compactionSettingsFor: () => ({auto: true, threshold: null}),
      permissionMode: () => 'supervised',
      platform: 'darwin',
      sandboxFolders: {
        hiddenFolders: [],
        treesFolder: '/trees',
        workingCopiesFolder: '/working-copies',
      },
      listedModels: () => [],
      attachmentDirs: {
        store: attachmentsDir,
        links: `${attachmentsDir}-trees`,
      },
      now,
      onTurnsChanged: rows.turnsChanged,
      onReplyFinished: rows.replyFinished,
      toolLibrariesFor: treeId => skills.forReply(treeId),
    }),
    treeFiles: {
      withChangedFiles: async (treeId, replies) =>
        treeHasFiles
          ? replies.map(reply => ({
              ...reply,
              files: [{path: `${treeId}.md`, change: 'created', size: 1}],
            }))
          : replies,
      listFiles: async () => null,
      saveFilesCopy: async () => null,
      describeFile: async () => null,
      openFile: async () => false,
      revealFile: async () => false,
      saveFileCopy: async () => null,
      thumbnail: async () => null,
      showFiles: shown => {
        shownFiles.push(shown)
      },
      treeDeleted: treeId => {
        unwatchedTrees.push(treeId)
      },
      workInFolder: async request => {
        linkRequests.push(request)

        return linkOutcome
      },
      moveFilesToFolder: async request => {
        linkRequests.push(request)

        return linkOutcome
      },
      putThreadInFolder: async () => undefined,
      stopWorkingInFolder: async () => undefined,
      setFolderSync: () => undefined,
    },
    connections: createConnections({
      db,
      hosts: {
        connect: () => undefined,
        send: sendToHost,
        stop: () => undefined,
      },
      publish,
      requestFor: provider =>
        provider === 'claude' ? {program: null, configDir: '/claude'} : null,
      openExternal: () => undefined,
      now,
      onReady: () => undefined,
    }),
    attachments: createAttachments({
      db,
      dir: attachmentsDir,
      links: `${attachmentsDir}-trees`,
      droppedPath: () => null,
      extract: async () => ({type: 'unsupported'}),
    }),
    images: {
      load: async url => {
        loaded.push(url)

        return {dataUrl: 'data:image/png;base64,iVBORw0KGgo='}
      },
    },
    settings,
    systemPrompts: createSystemPrompts(db, settings),
    mcpServers: createMcpServers(db),
    mcp: {...mcp, import: async () => imported},
    skills,
    layout: createLayout(db),
    downloadGitAgain: () => {
      downloadsAgain += 1
    },
    publish,
  }

  await environment
  published = []
})

afterEach(() => {
  fs.rmSync(attachmentsDir, {recursive: true, force: true})
  fs.rmSync(`${attachmentsDir}-trees`, {recursive: true, force: true})
})

function bytesOf(text: string) {
  return new TextEncoder().encode(text)
}

type Sent = Command | {type: 'app.ping'; nonce: string; extra: true}

async function send(raw: Sent) {
  return dispatchCommand(raw, trusted, deps)
}

async function createTree() {
  const outcome = await send({type: 'tree.create'})

  if (!outcome.ok) throw new Error(outcome.error.message)

  return TreeSchema.parse(outcome.value)
}

async function sendPrompt(
  treeId: string,
  parentReplyId: string | null,
  text = 'Hi'
) {
  const outcome = await send({
    type: 'prompt.send',
    model: picked,
    treeId,
    parentReplyId,
    text,
  })

  if (!outcome.ok) throw new Error(outcome.error.message)

  return PromptSendResult.parse(outcome.value)
}

function answer(treeId: string, replyId: string) {
  deps.turns.hostRecorded('claude', {
    type: 'REPLY_RECORDED',
    treeId,
    replyId,
    model: 'fake',
    session: {sessionId: 's1', messageId: replyId},
  })
  deps.turns.hostEvent('claude', {
    type: 'RUN_FINISHED',
    treeId,
    replyId,
    status: 'complete',
  })
}

async function listed() {
  const outcome = await send({type: 'tree.list'})

  if (!outcome.ok) throw new Error(outcome.error.message)

  return TreeListResult.parse(outcome.value).trees
}

function changed() {
  return published.flatMap(event =>
    event.type === 'TREE_CHANGED' ? [event.tree] : []
  )
}

describe('app.ping', () => {
  it('round-trips the nonce with the time main received it', async () => {
    const outcome = await send({type: 'app.ping', nonce: 'n-1'})

    expect(outcome).toEqual({
      ok: true,
      value: {nonce: 'n-1', receivedAt: '2026-10-19T12:00:00.000Z'},
    })
  })

  it('rejects a command carrying an unknown key', async () => {
    const outcome = await send({type: 'app.ping', nonce: 'n-1', extra: true})
    expect(outcome).toMatchObject({ok: false, error: {code: 'invalid-command'}})
  })

  it('refuses a sender that is not the top-level app frame', async () => {
    const outcome = await dispatchCommand(
      {type: 'app.ping', nonce: 'n-1'},
      {isTopLevelAppFrame: false},
      deps
    )

    expect(outcome).toMatchObject({
      ok: false,
      error: {code: 'untrusted-sender'},
    })
  })
})

describe('Trees', () => {
  it('creates an untitled Tree and tells every window', async () => {
    const tree = await createTree()

    expect(tree).toMatchObject({
      title: null,
      createdAt: '2026-10-19T12:00:00.000Z',
    })
    expect(published).toEqual([{type: 'TREE_CREATED', tree}])
  })

  it('makes the new Tree’s folder of attachment links at once, so another Tree’s Reply already hides it', async () => {
    const tree = await createTree()

    expect(
      fs.statSync(path.join(`${attachmentsDir}-trees`, tree.id)).isDirectory()
    ).toBe(true)
  })

  it('lists Trees newest first', async () => {
    const first = await createTree()
    clock = new Date('2026-10-20T12:00:00.000Z')
    const second = await createTree()

    expect(await send({type: 'tree.list'})).toEqual({
      ok: true,
      value: {trees: [second, first]},
    })
  })

  it('answers not-found for a Tree that does not exist', async () => {
    const outcome = await send({
      type: 'tree.open',
      treeId: '01a16096-00ad-7d3b-8205-6b76ddc26ce0',
    })

    expect(outcome).toMatchObject({ok: false, error: {code: 'not-found'}})
  })

  it('renames a Tree, trimmed, and tells every window', async () => {
    const tree = await createTree()

    const outcome = await send({
      type: 'tree.rename',
      treeId: tree.id,
      title: '  Trip planning ',
    })

    const renamed = {...tree, title: 'Trip planning'}

    expect(outcome).toEqual({ok: true, value: renamed})
    expect(published.at(-1)).toEqual({type: 'TREE_CHANGED', tree: renamed})
    expect(await send({type: 'tree.list'})).toEqual({
      ok: true,
      value: {trees: [renamed]},
    })
  })

  it('refuses a blank title', async () => {
    const tree = await createTree()

    const outcome = await send({
      type: 'tree.rename',
      treeId: tree.id,
      title: '   ',
    })

    expect(outcome).toMatchObject({ok: false, error: {code: 'invalid-command'}})
  })

  it('keeps a Tree’s Setup command trimmed, tells every window, and takes it away when it is blank', async () => {
    const tree = await createTree()

    const set = await send({
      type: 'tree.set-setup-command',
      treeId: tree.id,
      command: '  bun install ',
    })

    expect(tree.setupCommand).toBeNull()
    expect(set).toEqual({
      ok: true,
      value: {...tree, setupCommand: 'bun install'},
    })
    expect(published.at(-1)).toEqual({
      type: 'TREE_CHANGED',
      tree: {...tree, setupCommand: 'bun install'},
    })

    const cleared = await send({
      type: 'tree.set-setup-command',
      treeId: tree.id,
      command: '  ',
    })

    expect(cleared).toEqual({ok: true, value: {...tree, setupCommand: null}})
  })
})

describe('a Tree’s own Permission mode', () => {
  it('gives a Tree its own mode, tells every window, and takes it away with null', async () => {
    const tree = await createTree()

    const set = await send({
      type: 'tree.set-permission-mode',
      treeId: tree.id,
      mode: 'full-access',
    })

    expect(tree.permissionMode).toBeNull()
    expect(set).toEqual({
      ok: true,
      value: {...tree, permissionMode: 'full-access'},
    })
    expect(published.at(-1)).toEqual({
      type: 'TREE_CHANGED',
      tree: {...tree, permissionMode: 'full-access'},
    })

    const cleared = await send({
      type: 'tree.set-permission-mode',
      treeId: tree.id,
      mode: null,
    })

    expect(cleared).toEqual({ok: true, value: {...tree, permissionMode: null}})
    expect(published.at(-1)).toEqual({
      type: 'TREE_CHANGED',
      tree: {...tree, permissionMode: null},
    })
  })

  it('takes every listed Tree’s own mode away, telling every window of each it changed and skipping Trees with none or gone', async () => {
    const auto = await createTree()
    const full = await createTree()
    const follows = await createTree()
    const kept = await createTree()

    for (const [treeId, mode] of [
      [auto.id, 'auto'],
      [full.id, 'full-access'],
      [kept.id, 'auto-accept-edits'],
    ] as const) {
      await send({type: 'tree.set-permission-mode', treeId, mode})
    }

    published = []

    const outcome = await send({
      type: 'trees.use-global-permission-mode',
      treeIds: [auto.id, full.id, follows.id, crypto.randomUUID()],
    })

    expect(outcome).toEqual({ok: true, value: {}})
    expect(published).toEqual([
      {type: 'TREE_CHANGED', tree: {...auto, permissionMode: null}},
      {type: 'TREE_CHANGED', tree: {...full, permissionMode: null}},
    ])
    expect(await send({type: 'tree.list'})).toMatchObject({
      ok: true,
      value: {
        trees: expect.arrayContaining([
          expect.objectContaining({
            id: kept.id,
            permissionMode: 'auto-accept-edits',
          }),
        ]),
      },
    })
  })

  it('lists a Tree’s Always allow grants, and revoking one leaves the others and tells every window', async () => {
    const tree = await createTree()
    const {reply} = await sendPrompt(tree.id, null)

    for (const [approvalId, host] of [
      ['a1', 'example.com'],
      ['a2', 'example.org'],
    ] as const) {
      deps.turns.hostEvent('claude', {
        type: 'APPROVAL_REQUESTED',
        treeId: tree.id,
        replyId: reply.id,
        approvalId,
        action: {kind: 'host', host},
      })
      await send({
        type: 'reply.answer-approval',
        treeId: tree.id,
        replyId: reply.id,
        approvalId,
        answer: 'always-allow',
      })
    }

    const opened = await send({type: 'tree.open', treeId: tree.id})

    if (!opened.ok) throw new Error(opened.error.message)

    const both = TreeSchema.parse(opened.value)

    const revoked = await send({
      type: 'tree.revoke-grant',
      treeId: tree.id,
      grant: {kind: 'host', host: 'example.com'},
    })

    const left = {...both, grants: [{kind: 'host', host: 'example.org'}]}

    expect(tree.grants).toEqual([])
    expect(both.grants).toEqual([
      {kind: 'host', host: 'example.com'},
      {kind: 'host', host: 'example.org'},
    ])
    expect(revoked).toEqual({ok: true, value: left})
    expect(published.at(-1)).toEqual({type: 'TREE_CHANGED', tree: left})
  })

  it.each([
    {type: 'tree.set-permission-mode', mode: 'supervised'},
    {type: 'tree.revoke-grant', grant: {kind: 'edits-in-tree'}},
  ] as const)(
    'answers not-found for $type on a Tree that does not exist',
    async command => {
      expect(
        await send({...command, treeId: crypto.randomUUID()})
      ).toMatchObject({ok: false, error: {code: 'not-found'}})
    }
  )
})

describe('a Tree’s row', () => {
  it('shows the root Prompt’s first line and when the last Prompt was sent, and tells every window as each is sent', async () => {
    const tree = await createTree()
    clock = new Date('2026-10-19T13:00:00.000Z')

    const root = await sendPrompt(
      tree.id,
      null,
      '\n   \n  Plan a trip to Lisbon  \nin May'
    )

    answer(tree.id, root.reply.id)
    clock = new Date('2026-10-19T14:00:00.000Z')
    await sendPrompt(tree.id, root.reply.id, 'Make it cheaper')

    const first = {
      ...tree,
      firstLine: 'Plan a trip to Lisbon',
      lastActiveAt: '2026-10-19T13:00:00.000Z',
    }

    const second = {
      ...first,
      lastActiveAt: '2026-10-19T14:00:00.000Z',
    }

    expect(tree).toMatchObject({
      firstLine: null,
      lastActiveAt: '2026-10-19T12:00:00.000Z',
      unseenFailure: false,
    })
    expect(await listed()).toEqual([second])
    expect(changed()).toEqual([first, second])
  })

  it('cuts a long first line to the longest title', async () => {
    const tree = await createTree()
    await sendPrompt(
      tree.id,
      null,
      `${'a'.repeat(TREE_TITLE_MAX_LENGTH + 1)}\nmore`
    )

    expect((await listed())[0]?.firstLine).toBe(
      'a'.repeat(TREE_TITLE_MAX_LENGTH)
    )
  })

  it('lists the Tree last active first', async () => {
    const older = await createTree()
    clock = new Date('2026-10-20T12:00:00.000Z')
    const newer = await createTree()
    clock = new Date('2026-10-21T12:00:00.000Z')
    await sendPrompt(older.id, null)

    expect((await listed()).map(tree => tree.id)).toEqual([older.id, newer.id])
  })

  it('tells every window when a Prompt is deleted', async () => {
    const tree = await createTree()
    clock = new Date('2026-10-19T13:00:00.000Z')
    const root = await sendPrompt(tree.id, null)
    answer(tree.id, root.reply.id)
    clock = new Date('2026-10-19T14:00:00.000Z')
    const next = await sendPrompt(tree.id, root.reply.id)
    answer(tree.id, next.reply.id)

    await send({
      type: 'prompt.delete',
      treeId: tree.id,
      promptId: next.prompt.id,
    })

    const lastActiveAt = '2026-10-19T13:00:00.000Z'

    expect(changed().at(-1)).toMatchObject({id: tree.id, lastActiveAt})
    expect((await listed())[0]?.lastActiveAt).toBe(lastActiveAt)
  })

  it.each([
    [
      'its host reports it failed',
      (treeId: string, replyId: string) =>
        deps.turns.hostEvent('claude', {
          type: 'RUN_FINISHED',
          treeId,
          replyId,
          status: 'failed',
          failure: {code: 'provider-error', message: 'Overloaded.'},
        }),
    ],
    ['its host crashes', () => deps.turns.hostCrashed('claude')],
  ])(
    'has an unseen failure once a Reply fails as %s, until the Tree is opened',
    async (_case, failIt) => {
      const tree = await createTree()
      const {reply} = await sendPrompt(tree.id, null)
      failIt(tree.id, reply.id)

      expect(changed().at(-1)).toMatchObject({
        id: tree.id,
        unseenFailure: true,
      })
      expect((await listed())[0]?.unseenFailure).toBe(true)

      const opened = await send({type: 'tree.open', treeId: tree.id})
      const [seen] = await listed()

      expect(seen?.unseenFailure).toBe(false)
      expect(opened).toEqual({ok: true, value: seen})
      expect(published.at(-1)).toMatchObject({
        type: 'TREE_CHANGED',
        tree: {id: tree.id, unseenFailure: false},
      })

      const count = published.length
      const openedAgain = await send({type: 'tree.open', treeId: tree.id})

      expect(openedAgain).toEqual({ok: true, value: seen})
      expect(published).toHaveLength(count)
    }
  )

  it('has an unseen failure when the host can’t be reached', async () => {
    const tree = await createTree()
    hostReachable = false
    await sendPrompt(tree.id, null)

    expect((await listed())[0]?.unseenFailure).toBe(true)
  })
})

describe('deleting a Tree', () => {
  it('deletes it with its Turns, stops watching its folder and tells every window', async () => {
    const tree = await createTree()
    const root = await sendPrompt(tree.id, null)
    answer(tree.id, root.reply.id)
    await sendPrompt(tree.id, root.reply.id)

    expect(await send({type: 'tree.delete', treeId: tree.id})).toEqual({
      ok: true,
      value: {},
    })
    expect(published.at(-1)).toEqual({type: 'TREE_DELETED', treeId: tree.id})
    expect(await listed()).toEqual([])
    expect(deps.turns.list(tree.id)).toEqual({prompts: [], replies: []})
    expect(unwatchedTrees).toEqual([tree.id])
  })

  it('ends each Reply streaming in it, asks its host to stop, and deletes it at once', async () => {
    const tree = await createTree()
    const root = await sendPrompt(tree.id, null)
    answer(tree.id, root.reply.id)
    const first = await sendPrompt(tree.id, root.reply.id)
    const second = await sendPrompt(tree.id, root.reply.id)
    hostCommands = []

    expect(await send({type: 'tree.delete', treeId: tree.id})).toEqual({
      ok: true,
      value: {},
    })
    expect(hostCommands).toEqual([
      {type: 'reply.stop', replyId: first.reply.id},
      {type: 'reply.stop', replyId: second.reply.id},
    ])
    expect(published.slice(-3)).toEqual([
      {
        type: 'RUN_FINISHED',
        treeId: tree.id,
        replyId: first.reply.id,
        status: 'stopped',
      },
      {
        type: 'RUN_FINISHED',
        treeId: tree.id,
        replyId: second.reply.id,
        status: 'stopped',
      },
      {type: 'TREE_DELETED', treeId: tree.id},
    ])
    expect(await listed()).toEqual([])
  })

  it('answers not-found for a Tree that does not exist', async () => {
    expect(
      await send({type: 'tree.delete', treeId: crypto.randomUUID()})
    ).toMatchObject({ok: false, error: {code: 'not-found'}})
  })
})

describe('Reply commands', () => {
  it('sends a Prompt, which the Tree’s Turns then list', async () => {
    const tree = await createTree()

    const outcome = await send({
      type: 'prompt.send',
      model: picked,
      treeId: tree.id,
      parentReplyId: null,
      text: ' Hello ',
    })

    if (!outcome.ok) throw new Error(outcome.error.message)

    const {prompt, reply} = PromptSendResult.parse(outcome.value)

    expect(prompt.text).toBe('Hello')
    expect(hostCommands).toMatchObject([
      {type: 'reply.start', request: {replyId: reply.id}},
    ])
    expect(await send({type: 'tree.turns', treeId: tree.id})).toEqual({
      ok: true,
      value: {prompts: [prompt], replies: [reply]},
    })
  })

  it('lists each Reply with the files the Tree’s files say it changed', async () => {
    const tree = await createTree()
    await send({
      type: 'prompt.send',
      model: picked,
      treeId: tree.id,
      parentReplyId: null,
      text: 'Write it down',
    })
    treeHasFiles = true

    expect(await send({type: 'tree.turns', treeId: tree.id})).toMatchObject({
      ok: true,
      value: {replies: [{files: [{path: `${tree.id}.md`}]}]},
    })
  })

  it.each([
    [
      'a Tree that does not exist',
      async () => ({treeId: crypto.randomUUID(), parentReplyId: null}),
    ],
    [
      'a Reply the Tree doesn’t have',
      async () => ({
        treeId: (await createTree()).id,
        parentReplyId: crypto.randomUUID(),
      }),
    ],
  ])('answers not-found for a Prompt into %s', async (_case, where) => {
    expect(
      await send({
        type: 'prompt.send',
        model: picked,
        ...(await where()),
        text: 'Hi',
      })
    ).toMatchObject({ok: false, error: {code: 'not-found'}})
  })

  it('stops a streaming Reply, and answers with why it can’t', async () => {
    const tree = await createTree()

    const sent = await send({
      type: 'prompt.send',
      model: picked,
      treeId: tree.id,
      parentReplyId: null,
      text: 'Hi',
    })

    if (!sent.ok) throw new Error(sent.error.message)

    const {reply} = PromptSendResult.parse(sent.value)

    const stop = {
      type: 'reply.stop',
      treeId: tree.id,
      replyId: reply.id,
    } as const

    expect(await send(stop)).toEqual({ok: true, value: {}})
    expect(hostCommands.at(-1)).toEqual({type: 'reply.stop', replyId: reply.id})
    expect(await send({...stop, replyId: crypto.randomUUID()})).toEqual({
      ok: false,
      error: {
        code: 'handler-failed',
        message: 'That Reply isn’t being written.',
      },
    })
  })

  it('keeps a password given on an Approval card from the host, and gives it to that Reply’s first uz-admin with no second card, while another command ends', async () => {
    const tree = await createTree()
    const {reply} = await sendPrompt(tree.id, null)
    deps.turns.hostEvent('claude', {
      type: 'APPROVAL_REQUESTED',
      treeId: tree.id,
      replyId: reply.id,
      approvalId: 'a1',
      toolCallId: 'call-1',
      action: {
        kind: 'command',
        command: 'uz-admin whoami',
        outsideSandbox: true,
        asksAdminPassword: true,
      },
    })
    hostCommands = []
    published = []

    await send({
      type: 'reply.answer-approval',
      treeId: tree.id,
      replyId: reply.id,
      approvalId: 'a1',
      answer: 'allow-once',
      adminPassword: 'hunter2',
    })

    expect(JSON.stringify([hostCommands, published])).not.toContain('hunter2')
    deps.adminAsks.commandEnded(reply.id, 'call-2')
    await expect(
      deps.adminAsks.ask({
        treeId: tree.id,
        replyId: reply.id,
        command: 'whoami',
        args: ['whoami'],
        asksPassword: true,
      })
    ).resolves.toEqual({allowed: true, password: 'hunter2'})
  })

  it('answers an approval card, keeping Always allow for the Tree’s later Replies, and answers not-found for one no longer waiting', async () => {
    const tree = await createTree()
    const {reply} = await sendPrompt(tree.id, null)
    deps.turns.hostEvent('claude', {
      type: 'APPROVAL_REQUESTED',
      treeId: tree.id,
      replyId: reply.id,
      approvalId: 'a1',
      action: {kind: 'host', host: 'example.com'},
    })
    hostCommands = []

    const answered = {
      type: 'reply.answer-approval',
      treeId: tree.id,
      replyId: reply.id,
      approvalId: 'a1',
      answer: 'always-allow',
    } as const

    expect(await send(answered)).toEqual({ok: true, value: {}})
    expect(hostCommands).toEqual([
      {type: 'approval.answer', approvalId: 'a1', answer: 'always-allow'},
    ])

    answer(tree.id, reply.id)
    hostCommands = []

    expect(await send(answered)).toMatchObject({
      ok: false,
      error: {code: 'not-found'},
    })

    await sendPrompt(tree.id, reply.id)

    expect(hostCommands).toMatchObject([
      {
        type: 'reply.start',
        request: {
          permissionMode: 'supervised',
          grants: [{kind: 'host', host: 'example.com'}],
        },
      },
    ])
  })

  it('tells every window the Tree changed on Always allow, even when the host can’t be reached', async () => {
    const tree = await createTree()
    const {reply} = await sendPrompt(tree.id, null)
    deps.turns.hostEvent('claude', {
      type: 'APPROVAL_REQUESTED',
      treeId: tree.id,
      replyId: reply.id,
      approvalId: 'a1',
      action: {kind: 'host', host: 'example.com'},
    })
    hostReachable = false
    published = []

    const outcome = await send({
      type: 'reply.answer-approval',
      treeId: tree.id,
      replyId: reply.id,
      approvalId: 'a1',
      answer: 'always-allow',
    })

    expect(outcome).toMatchObject({ok: false})
    expect(changed().map(changedTree => changedTree.grants)).toEqual([
      [{kind: 'host', host: 'example.com'}],
    ])
  })

  it('answers not-found for retrying a Reply the Tree doesn’t have', async () => {
    const tree = await createTree()

    expect(
      await send({
        type: 'reply.retry',
        treeId: tree.id,
        replyId: crypto.randomUUID(),
      })
    ).toMatchObject({ok: false, error: {code: 'not-found'}})
  })

  it('answers not-found for deleting a Prompt the Tree doesn’t have', async () => {
    const tree = await createTree()

    expect(
      await send({
        type: 'prompt.delete',
        treeId: tree.id,
        promptId: crypto.randomUUID(),
      })
    ).toMatchObject({
      ok: false,
      error: {code: 'not-found', message: 'That Prompt no longer exists.'},
    })
  })
})

describe('attachments', () => {
  it('attaches a pasted file, which a Prompt with no text then sends and lists, leaving its Tree no first line', async () => {
    const tree = await createTree()

    const added = await send({
      type: 'attachment.add',
      file: {type: 'pasted', name: 'notes.txt', bytes: bytesOf('Hello')},
    })

    if (!added.ok) throw new Error(added.error.message)

    const {attachment} = AttachmentAddResult.parse(added.value)

    const sent = await send({
      type: 'prompt.send',
      model: picked,
      treeId: tree.id,
      parentReplyId: null,
      text: '',
      attachmentIds: [attachment.id],
    })

    expect(attachment).toEqual({
      id: expect.any(String),
      name: 'notes.txt',
      mediaType: 'text/plain',
      size: 5,
      shrunkSize: null,
      folderPath: null,
      missing: false,
      extraction: null,
    })
    expect(sent).toMatchObject({
      ok: true,
      value: {prompt: {text: '', attachments: [attachment]}},
    })
    expect(await send({type: 'tree.turns', treeId: tree.id})).toMatchObject({
      ok: true,
      value: {prompts: [{attachments: [attachment]}]},
    })
    expect((await listed())[0]?.firstLine).toBeNull()
  })

  it('lists a sent file whose copy is gone as missing', async () => {
    const tree = await createTree()

    const added = await send({
      type: 'attachment.add',
      file: {type: 'pasted', name: 'notes.txt', bytes: bytesOf('Hello')},
    })

    if (!added.ok) throw new Error(added.error.message)

    const {attachment} = AttachmentAddResult.parse(added.value)

    await send({
      type: 'prompt.send',
      model: picked,
      treeId: tree.id,
      parentReplyId: null,
      text: '',
      attachmentIds: [attachment.id],
    })
    fs.rmSync(attachmentsDir, {recursive: true})

    expect(await send({type: 'tree.turns', treeId: tree.id})).toMatchObject({
      ok: true,
      value: {prompts: [{attachments: [{id: attachment.id, missing: true}]}]},
    })
  })

  it('answers a send with each file whose copy is gone marked missing, so a Reply that fails at once still shows why', async () => {
    const tree = await createTree()

    const added = await send({
      type: 'attachment.add',
      file: {type: 'pasted', name: 'notes.txt', bytes: bytesOf('Hello')},
    })

    if (!added.ok) throw new Error(added.error.message)

    const {attachment} = AttachmentAddResult.parse(added.value)
    fs.rmSync(attachmentsDir, {recursive: true})

    expect(
      await send({
        type: 'prompt.send',
        model: picked,
        treeId: tree.id,
        parentReplyId: null,
        text: '',
        attachmentIds: [attachment.id],
      })
    ).toMatchObject({
      ok: true,
      value: {prompt: {attachments: [{id: attachment.id, missing: true}]}},
    })
  })
})

describe('attaching an image with the window’s shrunk copy', () => {
  it('keeps the shrunk copy with the original', async () => {
    const added = await send({
      type: 'attachment.add',
      file: {
        type: 'pasted',
        name: 'photo.png',
        bytes: Uint8Array.from([
          0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
        ]),
      },
      shrunk: Uint8Array.from([0xff, 0xd8, 0xff]),
    })

    expect(added).toMatchObject({
      ok: true,
      value: {attachment: {mediaType: 'image/png', size: 8, shrunkSize: 3}},
    })
  })
})

describe('file history', () => {
  it('starts the download of the app’s git again on Try again', async () => {
    expect(await send({type: 'snapshots.download-again'})).toEqual({
      ok: true,
      value: {},
    })
    expect(downloadsAgain).toBe(1)
  })
})

describe('the Tree’s files', () => {
  const fileId = '0'.repeat(32)

  it.each([
    {type: 'tree-file.describe', fileId},
    {type: 'tree-file.open', fileId, with: 'default-app'},
    {type: 'tree-file.reveal', fileId},
    {type: 'tree-file.save-copy', fileId},
    {type: 'tree-file.thumbnail', fileId},
  ] as const)(
    'answers not-found for $type of a file main never listed',
    async command => {
      expect(await send(command)).toMatchObject({
        ok: false,
        error: {code: 'not-found'},
      })
    }
  )

  it('hands the Reply the file tree shows, or none, on to tree files', async () => {
    const shown = {treeId: crypto.randomUUID(), replyId: crypto.randomUUID()}

    expect(await send({type: 'tree-files.show', shown})).toEqual({
      ok: true,
      value: {},
    })
    expect(await send({type: 'tree-files.show', shown: null})).toEqual({
      ok: true,
      value: {},
    })
    expect(shownFiles).toEqual([shown, null])
  })

  it.each(['tree-files.list', 'tree-files.save-copy'] as const)(
    'answers not-found for %s of a Tree or a Reply that doesn’t exist',
    async type => {
      const tree = await createTree()

      expect(
        await send({
          type,
          treeId: crypto.randomUUID(),
          replyId: crypto.randomUUID(),
        })
      ).toMatchObject({
        ok: false,
        error: {code: 'not-found', message: 'That Tree no longer exists.'},
      })
      expect(
        await send({type, treeId: tree.id, replyId: crypto.randomUUID()})
      ).toMatchObject({
        ok: false,
        error: {code: 'not-found', message: 'That Reply no longer exists.'},
      })
    }
  )
})

async function workIn(
  treeId: string,
  replyId: string | null = null,
  folder: string | null = null
) {
  return send({type: 'tree.work-in-folder', treeId, replyId, folder})
}

describe('working in a folder', () => {
  it('hands the Tree, Reply and folder on, then tells every window once the Tree works in the folder', async () => {
    const tree = await createTree()
    const replyId = crypto.randomUUID()
    linkOutcome = 'linked'

    expect(await workIn(tree.id, replyId, '/Users/me/project')).toEqual({
      ok: true,
      value: {outcome: 'linked'},
    })
    expect(linkRequests).toEqual([
      {treeId: tree.id, replyId, folder: '/Users/me/project'},
    ])
    expect(published.at(-1)).toEqual({type: 'TREE_CHANGED', tree})
  })

  it.each(['canceled', 'not-empty'] as const)(
    'tells no window when the outcome is %s',
    async outcome => {
      const tree = await createTree()
      linkOutcome = outcome
      published = []

      expect(await workIn(tree.id)).toEqual({ok: true, value: {outcome}})
      expect(published).toEqual([])
    }
  )
})

describe('connecting a Provider', () => {
  it('asks the Provider’s host to connect, then passes on what the user does', async () => {
    expect(await send({type: 'provider.connect', provider: 'claude'})).toEqual({
      ok: true,
      value: {},
    })
    await send({type: 'sign-in.code', provider: 'claude', code: ' code#s '})
    await send({type: 'sign-in.cancel', provider: 'claude'})

    expect(hostCommands).toEqual([
      {type: 'sign-in.start', request: {program: null, configDir: '/claude'}},
      {type: 'sign-in.code', code: 'code#s'},
      {type: 'sign-in.cancel'},
    ])
  })

  it('refuses an empty code', async () => {
    expect(
      await send({type: 'sign-in.code', provider: 'claude', code: '  '})
    ).toMatchObject({ok: false, error: {code: 'invalid-command'}})
  })
})

describe('loading a remote image', () => {
  it('fetches an http or https link and hands back what main fetched', async () => {
    const https = await send({
      type: 'image.load',
      url: 'https://a.example/1.png',
    })

    await send({type: 'image.load', url: 'http://b.example/2.png'})

    expect(loaded).toEqual([
      'https://a.example/1.png',
      'http://b.example/2.png',
    ])

    expect(https).toEqual({ok: true, value: {dataUrl: expect.any(String)}})
  })

  it('refuses any link that is not http or https, fetching nothing', async () => {
    expect(
      await send({type: 'image.load', url: 'file:///etc/passwd'})
    ).toMatchObject({ok: false, error: {code: 'invalid-command'}})
    expect(loaded).toEqual([])
  })
})

describe('the Layout', () => {
  it('saves a change and tells every window the Layout as now saved', async () => {
    const outcome = await send({
      type: 'layout.update',
      changes: {sidebarOpen: false},
    })

    const saved = {...DEFAULT_LAYOUT, sidebarOpen: false}

    expect(outcome).toEqual({ok: true, value: saved})
    expect(published).toEqual([{type: 'LAYOUT_CHANGED', layout: saved}])
  })
})

const DEFAULT_PRESET = /^You are a helpful assistant/

async function ownEntry(text: string) {
  const outcome = await send({type: 'system-prompt.create', name: 'Mine', text})

  if (!outcome.ok) throw new Error(outcome.error.message)

  return SystemPromptEntrySchema.parse(outcome.value)
}

async function setDefault(id: string) {
  await send({type: 'settings.update', changes: {defaultSystemPromptId: id}})
}

async function setSystemPrompt(treeId: string, text: string) {
  const outcome = await send({type: 'tree.set-system-prompt', treeId, text})

  if (!outcome.ok) throw new Error(outcome.error.message)

  return TreeSchema.parse(outcome.value)
}

function sentSystemPrompts() {
  return hostCommands.flatMap(command =>
    command.type === 'reply.start' ? [command.request.systemPrompt] : []
  )
}

async function repliesOf(treeId: string) {
  const outcome = await send({type: 'tree.turns', treeId})

  if (!outcome.ok) throw new Error(outcome.error.message)

  return TreeTurnsResult.parse(outcome.value).replies
}

describe('System prompts', () => {
  it('saves the user’s own after the presets and tells every window the library', async () => {
    const entry = await ownEntry('Talk like a pirate.')

    const updated = await send({
      type: 'system-prompt.update',
      id: entry.id,
      name: 'Pirate',
      text: 'Talk like a sailor.',
    })

    expect(updated).toEqual({
      ok: true,
      value: {...entry, name: 'Pirate', text: 'Talk like a sailor.'},
    })
    expect(
      published.map(event =>
        event.type === 'SYSTEM_PROMPTS_CHANGED'
          ? event.systemPrompts.entries
              .slice(PRESETS.length)
              .map(one => one.text)
          : event.type
      )
    ).toEqual([['Talk like a pirate.'], ['Talk like a sailor.']])
  })

  it('answers not-found for an entry the library doesn’t have', async () => {
    const id = crypto.randomUUID()

    expect(
      await send({type: 'system-prompt.update', id, name: 'Gone', text: ''})
    ).toMatchObject({ok: false, error: {code: 'not-found'}})
    expect(await send({type: 'system-prompt.delete', id})).toMatchObject({
      ok: false,
      error: {code: 'not-found'},
    })
  })

  it('refuses to change or delete a preset, telling no window anything', async () => {
    expect(
      await send({
        type: 'system-prompt.update',
        id: 'concise',
        name: 'Mine',
        text: 'x',
      })
    ).toMatchObject({ok: false, error: {code: 'handler-failed'}})
    expect(
      await send({type: 'system-prompt.delete', id: 'default'})
    ).toMatchObject({ok: false, error: {code: 'handler-failed'}})
    expect(published).toEqual([])
  })

  it('gives a new Tree a copy of the default, which no later change to the library or the default touches', async () => {
    const entry = await ownEntry('Talk like a pirate.')
    await setDefault(entry.id)
    const tree = await createTree()

    await send({
      type: 'system-prompt.update',
      id: entry.id,
      name: 'Pirate',
      text: 'Talk like a sailor.',
    })
    await setDefault('concise')
    await send({type: 'system-prompt.delete', id: entry.id})

    expect(tree.systemPrompt.text).toBe('Talk like a pirate.')
    expect(await listed()).toEqual([tree])
  })

  it('falls back to the Default preset once the default is deleted, and tells every window the library and the Setting', async () => {
    const entry = await ownEntry('Talk like a pirate.')
    await setDefault(entry.id)
    published = []

    await send({type: 'system-prompt.delete', id: entry.id})

    expect(published).toEqual([
      {type: 'SYSTEM_PROMPTS_CHANGED', systemPrompts: {entries: PRESETS}},
      {
        type: 'SETTINGS_CHANGED',
        settings: expect.objectContaining({defaultSystemPromptId: 'default'}),
      },
    ])
    expect((await createTree()).systemPrompt.text).toMatch(DEFAULT_PRESET)
  })

  it('sends a changed System prompt with the Tree’s later Replies, while each earlier one keeps what it ran under', async () => {
    const tree = await createTree()
    const first = await sendPrompt(tree.id, null)
    answer(tree.id, first.reply.id)

    const changedTree = await setSystemPrompt(tree.id, 'Answer in French.')

    expect(changedTree.systemPrompt.text).toBe('Answer in French.')
    expect(published.at(-1)).toEqual({type: 'TREE_CHANGED', tree: changedTree})

    await sendPrompt(tree.id, first.reply.id)

    expect(sentSystemPrompts()).toEqual([
      expect.stringMatching(DEFAULT_PRESET),
      expect.stringMatching(/^Answer in French\.\n\n# Your files/),
    ])
    expect((await repliesOf(tree.id)).map(one => one.systemPromptId)).toEqual([
      tree.systemPrompt.id,
      changedTree.systemPrompt.id,
    ])
    expect(changedTree.systemPrompt.id).not.toBe(tree.systemPrompt.id)
  })

  it('keeps one record of the same text, which Trees and Replies under it share', async () => {
    const tree = await createTree()
    const other = await createTree()
    const french = await setSystemPrompt(other.id, 'Answer in French.')
    const back = await setSystemPrompt(other.id, tree.systemPrompt.text)
    const {reply} = await sendPrompt(tree.id, null)

    expect(french.systemPrompt.id).not.toBe(tree.systemPrompt.id)
    expect(back.systemPrompt).toEqual(tree.systemPrompt)
    expect(reply.systemPromptId).toBe(tree.systemPrompt.id)
  })

  it('retries a Reply under the System prompt it first ran under', async () => {
    const tree = await createTree()
    const {reply} = await sendPrompt(tree.id, null)
    deps.turns.hostEvent('claude', {
      type: 'RUN_FINISHED',
      treeId: tree.id,
      replyId: reply.id,
      status: 'failed',
      failure: {code: 'host-crashed', message: 'Claude stopped unexpectedly.'},
    })
    await setSystemPrompt(tree.id, 'Answer in French.')

    await send({type: 'reply.retry', treeId: tree.id, replyId: reply.id})

    expect(sentSystemPrompts()).toEqual([
      expect.stringMatching(DEFAULT_PRESET),
      expect.stringMatching(DEFAULT_PRESET),
    ])
    expect((await repliesOf(tree.id))[0]?.systemPromptId).toBe(
      tree.systemPrompt.id
    )
  })

  it('answers not-found for changing a Tree that does not exist', async () => {
    expect(
      await send({
        type: 'tree.set-system-prompt',
        treeId: crypto.randomUUID(),
        text: '',
      })
    ).toMatchObject({ok: false, error: {code: 'not-found'}})
  })
})

async function setTools(treeId: string, changes: Partial<TreeTools>) {
  const outcome = await send({type: 'tree.set-tools', treeId, changes})

  if (!outcome.ok) throw new Error(outcome.error.message)

  return TreeSchema.parse(outcome.value)
}

function sentTools() {
  return hostCommands.flatMap(command =>
    command.type === 'reply.start' ? [command.request.tools] : []
  )
}

describe('the Tools panel', () => {
  it('gives a new Tree a copy of the Tools defaults, which no later change to the defaults touches', async () => {
    const before = await createTree()

    const defaults = {
      ...DEFAULT_TREE_TOOLS,
      webSearch: false,
      chatgptRemotePlugins: true,
    }

    await send({type: 'settings.update', changes: {toolDefaults: defaults}})

    clock = new Date('2026-10-20T12:00:00.000Z')

    const after = await createTree()

    expect(before.tools).toEqual(DEFAULT_TREE_TOOLS)
    expect(after.tools).toEqual(defaults)
    expect(await listed()).toEqual([after, before])
  })

  it('changes only that Tree, tells every window, and sends the change with the Tree’s next Reply and a Retry', async () => {
    const tree = await createTree()
    const other = await createTree()
    const first = await sendPrompt(tree.id, null)
    answer(tree.id, first.reply.id)
    published = []

    const noSearch = await setTools(tree.id, {webSearch: false})
    const connectors = await setTools(tree.id, {claudeConnectors: true})

    expect(noSearch.tools).toEqual({...DEFAULT_TREE_TOOLS, webSearch: false})
    expect(connectors.tools).toEqual({
      ...DEFAULT_TREE_TOOLS,
      webSearch: false,
      claudeConnectors: true,
    })
    expect(changed()).toEqual([noSearch, connectors])

    const {reply} = await sendPrompt(tree.id, first.reply.id)
    deps.turns.hostEvent('claude', {
      type: 'RUN_FINISHED',
      treeId: tree.id,
      replyId: reply.id,
      status: 'failed',
      failure: {code: 'host-crashed', message: 'Claude stopped unexpectedly.'},
    })
    await send({type: 'reply.retry', treeId: tree.id, replyId: reply.id})
    await sendPrompt(other.id, null)

    expect(sentTools()).toEqual([
      DEFAULT_TREE_TOOLS,
      connectors.tools,
      connectors.tools,
      DEFAULT_TREE_TOOLS,
    ])
  })

  it('answers not-found for changing a Tree that does not exist', async () => {
    expect(
      await send({
        type: 'tree.set-tools',
        treeId: crypto.randomUUID(),
        changes: {webSearch: false},
      })
    ).toMatchObject({ok: false, error: {code: 'not-found'}})
  })
})

const githubServer: McpTransport = {
  type: 'stdio',
  command: 'npx',
  args: ['-y', 'github-mcp'],
  env: {GITHUB_TOKEN: 'ghp_1'},
}

const linearServer: McpTransport = {
  type: 'http',
  url: 'https://mcp.linear.app/mcp',
  headers: {},
}

async function addServers() {
  const outcome = await send({
    type: 'mcp-server.add',
    servers: [
      {name: 'GitHub', transport: githubServer},
      {name: 'Linear', transport: linearServer},
    ],
  })

  if (!outcome.ok) throw new Error(outcome.error.message)

  return McpServerLibrarySchema.parse(outcome.value)
}

async function setMcpServer(treeId: string, serverId: string, on: boolean) {
  const outcome = await send({
    type: 'tree.set-mcp-server',
    treeId,
    serverId,
    on,
  })

  if (!outcome.ok) throw new Error(outcome.error.message)

  return TreeSchema.parse(outcome.value)
}

function sentMcpServers() {
  return hostCommands.flatMap(command =>
    command.type === 'reply.start'
      ? [command.request.mcpServers.map(server => server.id)]
      : []
  )
}

function statusesTold() {
  return published.flatMap(event =>
    event.type === 'MCP_SERVERS_CHANGED'
      ? [event.mcpServerStatus.map(status => status.serverId)]
      : []
  )
}

function missingTold() {
  return published.flatMap(event =>
    event.type === 'MCP_SERVERS_CHANGED' ? [event.missingPrograms] : []
  )
}

function connected(serverId: string) {
  mcp.statusChanged({
    type: 'MCP_SERVER_STATUS',
    provider: 'claude',
    serverId,
    status: 'connected',
  })
}

function libraries() {
  return published.flatMap(event =>
    event.type === 'MCP_SERVERS_CHANGED'
      ? [event.mcpServers.entries.map(entry => entry.id)]
      : []
  )
}

describe('MCP servers', () => {
  it('adds servers on in new Trees and off in every Tree already made, telling every window the library and the programs it lacks', async () => {
    const before = await createTree()
    published = []

    const {entries} = await addServers()
    const after = await createTree()

    expect(entries).toEqual([
      {
        id: 'github',
        name: 'GitHub',
        transport: githubServer,
        onInNewTrees: true,
      },
      {
        id: 'linear',
        name: 'Linear',
        transport: linearServer,
        onInNewTrees: true,
      },
    ])
    expect(libraries()).toEqual([['github', 'linear']])
    expect(missingTold()).toEqual([[{serverId: 'github', program: 'npx'}]])
    expect(changed()).toEqual([])
    expect(before.mcpServerIds).toEqual([])
    expect(after.mcpServerIds).toEqual(['github', 'linear'])
    expect(await listed()).toEqual([after, {...before, mcpServerIds: []}])
  })

  it('leaves a server off in new Trees once its “On in new Trees” is off, telling every window the library', async () => {
    await addServers()
    published = []

    const outcome = await send({
      type: 'mcp-server.set-on-in-new-trees',
      id: 'github',
      on: false,
    })

    expect(outcome).toMatchObject({
      ok: true,
      value: {id: 'github', onInNewTrees: false},
    })
    expect(libraries()).toEqual([['github', 'linear']])
    expect((await createTree()).mcpServerIds).toEqual(['linear'])
  })

  it('checks a server’s status as on in new Trees turns on, and not as it turns off', async () => {
    await addServers()
    mcpChecks = []

    await send({
      type: 'mcp-server.set-on-in-new-trees',
      id: 'github',
      on: false,
    })

    expect(mcpChecks).toEqual([])

    await send({type: 'mcp-server.set-on-in-new-trees', id: 'github', on: true})

    expect(mcpChecks).toEqual([
      {provider: 'claude', serverIds: ['github']},
      {provider: 'chatgpt', serverIds: ['github']},
    ])
  })

  it('switches a server on in one Tree, telling every window, and sends each Reply and Retry the servers on as the library holds them then', async () => {
    const tree = await createTree()
    const other = await createTree()
    await addServers()
    published = []

    const switched = await setMcpServer(tree.id, 'github', true)

    expect(switched.mcpServerIds).toEqual(['github'])
    expect(changed()).toEqual([switched])

    const {reply} = await sendPrompt(tree.id, null)
    deps.turns.hostEvent('claude', {
      type: 'RUN_FINISHED',
      treeId: tree.id,
      replyId: reply.id,
      status: 'failed',
      failure: {code: 'host-crashed', message: 'Claude stopped unexpectedly.'},
    })
    await send({
      type: 'mcp-server.update',
      id: 'github',
      name: 'Work GitHub',
      transport: {...githubServer, args: ['work']},
    })
    await send({type: 'reply.retry', treeId: tree.id, replyId: reply.id})
    await sendPrompt(other.id, null)

    const requests = hostCommands.flatMap(command =>
      command.type === 'reply.start' ? [command.request.mcpServers] : []
    )

    expect(requests).toEqual([
      [{id: 'github', transport: githubServer}],
      [{id: 'github', transport: {...githubServer, args: ['work']}}],
      [],
    ])
    expect((await setMcpServer(tree.id, 'github', false)).mcpServerIds).toEqual(
      []
    )
  })

  it('switches a deleted server off in every Tree, forgets its status, and tells every window the library with the statuses left and each Tree it was on in', async () => {
    await addServers()
    const tree = await createTree()
    const other = await setMcpServer((await createTree()).id, 'github', false)
    connected('github')
    connected('linear')
    published = []

    expect(await send({type: 'mcp-server.delete', id: 'github'})).toEqual({
      ok: true,
      value: {},
    })
    expect(libraries()).toEqual([['linear']])
    expect(changed()).toEqual([{...tree, mcpServerIds: ['linear']}])
    expect(statusesTold()).toEqual([['linear']])

    await sendPrompt(other.id, null)

    expect(sentMcpServers()).toEqual([['linear']])
  })

  it('keeps and tells no window a status reported after its server is deleted, so one added again under its id starts with none', async () => {
    await addServers()
    await send({type: 'mcp-server.delete', id: 'github'})
    published = []
    connected('github')

    await send({
      type: 'mcp-server.add',
      servers: [{name: 'GitHub', transport: githubServer}],
    })

    expect(
      published.filter(event => event.type === 'MCP_SERVER_STATUS')
    ).toEqual([])
    expect(statusesTold()).toEqual([[]])
  })

  it('forgets an edited server’s status when its settings change, and keeps it through a rename, telling every window the statuses left', async () => {
    await addServers()
    connected('github')
    published = []

    await send({
      type: 'mcp-server.update',
      id: 'github',
      name: 'Work GitHub',
      transport: githubServer,
    })

    expect(statusesTold()).toEqual([['github']])

    await send({
      type: 'mcp-server.update',
      id: 'github',
      name: 'Work GitHub',
      transport: {...githubServer, args: ['work']},
    })

    expect(statusesTold()).toEqual([['github'], []])
  })

  it('imports only the servers the library doesn’t hold under the same name and settings', async () => {
    await addServers()
    const otherLinear = {...linearServer, url: 'https://mcp.linear.app/v2'}
    imported = {
      servers: [
        {name: 'GitHub', transport: githubServer},
        {name: 'Linear', transport: otherLinear},
        {name: 'Work GitHub', transport: githubServer},
      ],
      dropped: [],
      file: '/home/sam/.claude.json',
    }

    expect(
      await send({type: 'mcp-server.import', from: 'claude-code'})
    ).toEqual({
      ok: true,
      value: {
        ...imported,
        servers: [
          {name: 'Linear', transport: otherLinear},
          {name: 'Work GitHub', transport: githubServer},
        ],
      },
    })
  })

  it('answers not-found for a server the library doesn’t have, or a Tree that doesn’t exist, telling no window anything', async () => {
    const tree = await createTree()
    await addServers()
    published = []

    const outcomes = await Promise.all([
      send({
        type: 'mcp-server.update',
        id: 'gone',
        name: 'Gone',
        transport: linearServer,
      }),
      send({type: 'mcp-server.set-on-in-new-trees', id: 'gone', on: true}),
      send({type: 'mcp-server.delete', id: 'gone'}),
      send({type: 'mcp-server.sign-in', serverId: 'gone', provider: 'claude'}),
      send({
        type: 'tree.set-mcp-server',
        treeId: tree.id,
        serverId: 'gone',
        on: true,
      }),
      send({
        type: 'tree.set-mcp-server',
        treeId: crypto.randomUUID(),
        serverId: 'github',
        on: true,
      }),
    ])

    expect(outcomes).toEqual(
      outcomes.map(() => ({
        ok: false,
        error: {code: 'not-found', message: expect.any(String)},
      }))
    )
    expect(published).toEqual([])
    expect(mcpSignIns).toEqual([])
  })

  it('signs in to a server on the Provider it names, with the server as the library holds it', async () => {
    await addServers()

    expect(
      await send({
        type: 'mcp-server.sign-in',
        serverId: 'linear',
        provider: 'chatgpt',
      })
    ).toEqual({ok: true, value: {}})
    expect(mcpSignIns).toEqual([
      {provider: 'chatgpt', server: {id: 'linear', transport: linearServer}},
    ])
  })

  it('checks the status of added servers on each Provider whose host is ready', async () => {
    readyProviders = ['chatgpt']

    await addServers()

    expect(mcpChecks).toEqual([
      {provider: 'chatgpt', serverIds: ['github', 'linear']},
    ])
  })

  it('adds, switches on and edits a server when its check can’t reach the host', async () => {
    const tree = await createTree()
    hostReachable = false

    const {entries} = await addServers()

    expect(entries.map(entry => entry.id)).toEqual(['github', 'linear'])
    expect((await setMcpServer(tree.id, 'linear', true)).mcpServerIds).toEqual([
      'linear',
    ])
    expect(
      await send({
        type: 'mcp-server.update',
        id: 'github',
        name: 'GitHub',
        transport: {...githubServer, args: ['work']},
      })
    ).toMatchObject({ok: true})
  })

  it('checks a server’s status as a Tree switches it on, and not as one switches it off', async () => {
    const tree = await createTree()
    await addServers()
    mcpChecks = []

    await setMcpServer(tree.id, 'linear', true)
    await setMcpServer(tree.id, 'linear', false)

    expect(mcpChecks).toEqual([
      {provider: 'claude', serverIds: ['linear']},
      {provider: 'chatgpt', serverIds: ['linear']},
    ])
  })

  it('checks an edited server’s status when its settings change, not when only its name does', async () => {
    await addServers()
    mcpChecks = []

    await send({
      type: 'mcp-server.update',
      id: 'github',
      name: 'Work GitHub',
      transport: githubServer,
    })

    expect(mcpChecks).toEqual([])

    await send({
      type: 'mcp-server.update',
      id: 'github',
      name: 'Work GitHub',
      transport: {...githubServer, args: ['work']},
    })

    expect(mcpChecks).toEqual([
      {provider: 'claude', serverIds: ['github']},
      {provider: 'chatgpt', serverIds: ['github']},
    ])
  })

  it('cancels the sign-in waiting for a server on the Provider it names', async () => {
    expect(
      await send({
        type: 'mcp-server.cancel-sign-in',
        serverId: 'linear',
        provider: 'claude',
      })
    ).toEqual({ok: true, value: {}})
    expect(mcpSignInsCanceled).toEqual([
      {provider: 'claude', serverId: 'linear'},
    ])
  })
})

function writeFile(file: string, text: string) {
  fs.mkdirSync(path.dirname(file), {recursive: true})
  fs.writeFileSync(file, text)
}

function writeSkill(folder: string, name: string) {
  writeFile(path.join(folder, 'SKILL.md'), `---\nname: ${name}\n---\n${name}.`)

  return folder
}

function newFolder(name: string) {
  const folder = path.join(attachmentsDir, name)
  fs.mkdirSync(folder, {recursive: true})

  return folder
}

async function value(raw: Sent) {
  const outcome = await send(raw)

  if (!outcome.ok) throw new Error(outcome.error.message)

  return outcome.value
}

const FolderAdded = z.strictObject({entry: SkillFolderEntrySchema})

async function addedFolder(folder: 'claude' | 'agents' | null) {
  return FolderAdded.parse(await value({type: 'skill-folder.add', folder}))
    .entry
}

async function addSkillFolder(folder: string) {
  pickedFolder = folder

  return addedFolder(null)
}

function skillsTold() {
  return published.flatMap(event =>
    event.type === 'SKILLS_CHANGED' ? [event.skills] : []
  )
}

function clashesTold() {
  return published.flatMap(event =>
    event.type === 'SKILLS_CHANGED' ? event.clashes : []
  )
}

function newPartsTold() {
  return published.flatMap(event =>
    event.type === 'SKILLS_CHANGED' ? event.newParts : []
  )
}

function sentSkills() {
  return hostCommands.flatMap(command =>
    command.type === 'reply.start'
      ? [
          {
            skills: command.request.skills,
            skillRoots: command.request.skillRoots,
            mcpServers: command.request.mcpServers.map(server => server.id),
          },
        ]
      : []
  )
}

const Switched = z.strictObject({
  tree: TreeSchema,
  clashes: z.array(SkillClashSchema),
})

async function skillSwitched(command: Sent) {
  return Switched.parse(await value(command))
}

function folderSkill(entry: {id: string}, name: string) {
  return {folderId: entry.id, name}
}

describe('the Skill library', () => {
  it('adds a picked folder with the Skills it holds, telling every window, and adds nothing when the picker is closed', async () => {
    const folder = newFolder('skills')
    writeSkill(path.join(folder, 'pdf'), 'pdf')

    const entry = await addSkillFolder(folder)

    expect(pickerLabels).toEqual(['Add Folder'])
    expect(entry).toEqual({
      id: expect.any(String),
      folder,
      onInNewTrees: true,
      skills: [
        {
          name: 'pdf',
          description: 'pdf.',
          folder: path.join(folder, 'pdf'),
          leftOut: [],
        },
      ],
      missing: false,
    })
    expect(skillsTold()).toEqual([{folders: [entry], plugins: []}])

    published = []
    pickedFolder = null

    expect(await value({type: 'skill-folder.add', folder: null})).toEqual({
      entry: null,
    })
    expect(published).toEqual([])
  })

  it('adds a vendor’s folder in one click, even before it exists, and refuses a folder already added', async () => {
    const entry = await addedFolder('claude')

    expect(pickerLabels).toEqual([])
    expect(entry).toMatchObject({
      folder: path.join(attachmentsDir, '.claude', 'skills'),
      skills: [],
      missing: true,
    })
    expect(
      await send({type: 'skill-folder.add', folder: 'claude'})
    ).toMatchObject({
      ok: false,
      error: {message: 'That folder is already in the Skill library.'},
    })
    expect((await addedFolder('agents')).folder).toBe(
      path.join(attachmentsDir, '.agents', 'skills')
    )
  })

  it('switches its Skills on in new Trees only, and each one in a Tree', async () => {
    const before = await createTree()
    const folder = newFolder('skills')
    writeSkill(path.join(folder, 'pdf'), 'pdf')
    writeSkill(path.join(folder, 'csv'), 'csv')
    const entry = await addSkillFolder(folder)

    const after = await createTree()

    expect(before.folderSkills).toEqual([])
    expect(after.folderSkills).toEqual([
      folderSkill(entry, 'csv'),
      folderSkill(entry, 'pdf'),
    ])

    await value({
      type: 'skill-folder.set-on-in-new-trees',
      id: entry.id,
      on: false,
    })

    expect((await createTree()).folderSkills).toEqual([])

    published = []

    const {tree, clashes} = await skillSwitched({
      type: 'tree.set-skill',
      treeId: before.id,
      folderId: entry.id,
      name: 'pdf',
      on: true,
    })

    expect(tree.folderSkills).toEqual([folderSkill(entry, 'pdf')])
    expect(clashes).toEqual([])
    expect(changed()).toEqual([tree])
  })

  it('lists a Skill found in two folders in each, and a Reply loads the one switched on', async () => {
    const first = newFolder('first')
    const second = newFolder('second')
    writeSkill(path.join(first, 'pdf'), 'pdf')
    writeSkill(path.join(second, 'pdf'), 'pdf')
    await addSkillFolder(first)
    const later = await addSkillFolder(second)
    const tree = await createTree()

    const library = SkillLibrarySchema.parse(
      await value({type: 'skills.rescan'})
    )

    expect(
      library.folders.map(({skills}) => skills.map(skill => skill.folder))
    ).toEqual([[path.join(first, 'pdf')], [path.join(second, 'pdf')]])

    await value({
      type: 'tree.set-skill',
      treeId: tree.id,
      folderId: later.id,
      name: 'pdf',
      on: true,
    })
    await sendPrompt(tree.id, null)

    expect(sentSkills()).toEqual([
      {
        skills: [{name: 'pdf', folder: path.join(second, 'pdf'), plugin: null}],
        skillRoots: [first, second],
        mcpServers: [],
      },
    ])
  })

  it('switches off, for a Skill switched on, any other on in the Tree that the Model calls the same in any case, and says which', async () => {
    const first = newFolder('first')
    const second = newFolder('second')
    writeSkill(path.join(first, 'pdf'), 'pdf')
    writeSkill(path.join(first, 'csv'), 'csv')
    writeSkill(path.join(second, 'pdf-upper'), 'PDF')
    const earlier = await addSkillFolder(first)
    const later = await addSkillFolder(second)
    const tree = await createTree()

    expect(tree.folderSkills).toEqual([
      folderSkill(earlier, 'csv'),
      folderSkill(earlier, 'pdf'),
    ])

    const on = await skillSwitched({
      type: 'tree.set-skill',
      treeId: tree.id,
      folderId: later.id,
      name: 'PDF',
      on: true,
    })

    expect(on.tree.folderSkills).toEqual([
      folderSkill(earlier, 'csv'),
      folderSkill(later, 'PDF'),
    ])
    expect(on.clashes).toEqual([
      {
        name: 'pdf',
        on: {type: 'folder', folder: second},
        off: {type: 'folder', folder: first},
      },
    ])
  })

  it('keeps a Skill on that leaves its folder and comes back, and leaves off one with its name that appears in another folder', async () => {
    const first = newFolder('first')
    const second = newFolder('second')
    const pdf = writeSkill(path.join(first, 'pdf'), 'pdf')
    const earlier = await addSkillFolder(first)
    await addSkillFolder(second)
    const tree = await createTree()

    fs.rmSync(pdf, {recursive: true})
    await value({type: 'skills.rescan'})
    writeSkill(path.join(second, 'pdf'), 'pdf')
    writeSkill(pdf, 'pdf')
    await sendPrompt(tree.id, null)

    expect(sentSkills().map(sent => sent.skills)).toEqual([
      [{name: 'pdf', folder: pdf, plugin: null}],
    ])
    expect((await createTree()).folderSkills).toEqual([
      folderSkill(earlier, 'pdf'),
    ])
  })

  it('switches on in a new Tree, of two Skills the Model calls the same, only the one added first among the folders and Plugins on in new Trees', async () => {
    const off = newFolder('off')
    const kit = newFolder('kit')
    const later = newFolder('later')
    writeSkill(path.join(off, 'pdf'), 'pdf')
    writeSkill(path.join(kit, 'skills', 'pdf'), 'pdf')
    writeSkill(path.join(later, 'pdf'), 'Pdf')
    writeSkill(path.join(later, 'zip'), 'zip')
    const offEntry = await addSkillFolder(off)
    await value({
      type: 'skill-folder.set-on-in-new-trees',
      id: offEntry.id,
      on: false,
    })
    clock = new Date('2026-10-19T13:00:00.000Z')
    const plugin = await addPlugin(kit)
    clock = new Date('2026-10-19T14:00:00.000Z')
    const laterEntry = await addSkillFolder(later)

    const tree = await createTree()

    expect(tree.pluginSkills).toEqual([{pluginId: plugin.id, name: 'pdf'}])
    expect(tree.folderSkills).toEqual([folderSkill(laterEntry, 'zip')])
  })

  it('switches off, when a folder is deleted, each of its Skills in every Tree', async () => {
    const first = newFolder('first')
    const second = newFolder('second')
    writeSkill(path.join(first, 'pdf'), 'pdf')
    writeSkill(path.join(first, 'csv'), 'csv')
    writeSkill(path.join(second, 'zip'), 'zip')
    const entry = await addSkillFolder(first)
    const kept = await addSkillFolder(second)
    const tree = await createTree()
    fs.rmSync(first, {recursive: true})
    published = []

    expect(await value({type: 'skill-folder.delete', id: entry.id})).toEqual({})
    expect(changed()).toEqual([
      {...tree, folderSkills: [folderSkill(kept, 'zip')]},
    ])
    expect(skillsTold()).toHaveLength(1)
    expect(
      await send({type: 'skill-folder.delete', id: entry.id})
    ).toMatchObject({ok: false, error: {code: 'not-found'}})
  })

  it('refuses to switch a Skill of a folder no longer in the library', async () => {
    const tree = await createTree()

    expect(
      await send({
        type: 'tree.set-skill',
        treeId: tree.id,
        folderId: crypto.randomUUID(),
        name: 'pdf',
        on: true,
      })
    ).toMatchObject({
      ok: false,
      error: {
        code: 'not-found',
        message: 'That Skill folder is no longer in the library.',
      },
    })
  })
})

interface PluginServer {
  type?: string
  command?: string
  args?: string[]
  url?: string
}

function writePlugin(folder: string, servers: Record<string, PluginServer>) {
  writeFile(
    path.join(folder, '.claude-plugin', 'plugin.json'),
    JSON.stringify({name: 'Review Kit'})
  )
  writeSkill(path.join(folder, 'skills', 'review'), 'review')
  writeFile(
    path.join(folder, '.mcp.json'),
    JSON.stringify({mcpServers: servers})
  )
  writeFile(path.join(folder, 'hooks', 'hooks.json'), '{}')
}

const reviewServers = {
  gh: {command: 'gh-mcp'},
  docs: {type: 'http', url: 'https://docs.test/mcp'},
}

async function addPlugin(folder: string) {
  return PluginEntrySchema.parse(await value({type: 'plugin.add', folder}))
}

async function wholeAfter(command: Sent) {
  const answered = await value(command)

  return (
    command.type === 'tree.set-mcp-server'
      ? TreeSchema.parse(answered)
      : Switched.parse(answered).tree
  ).wholePluginIds
}

describe('Plugins', () => {
  it('reads a picked Plugin without saving it, then adds its Skills and servers, on in new Trees only', async () => {
    const folder = newFolder('review-kit')
    writePlugin(folder, reviewServers)
    const before = await createTree()
    pickedFolder = folder

    const read = await value({type: 'plugin.read'})

    expect(pickerLabels).toEqual(['Add Plugin'])
    expect(read).toMatchObject({
      found: {name: 'Review Kit', unsupported: ['Hooks, which never run']},
    })
    expect(
      SkillLibrarySchema.parse(await value({type: 'skills.rescan'}))
    ).toEqual({folders: [], plugins: []})

    published = []
    mcpChecks = []
    const plugin = await addPlugin(folder)

    expect(plugin).toEqual({
      id: expect.any(String),
      folder,
      name: 'Review Kit',
      namespaced: true,
      onInNewTrees: true,
      skills: [
        {
          name: 'review',
          description: 'review.',
          folder: path.join(folder, 'skills', 'review'),
          leftOut: [],
        },
      ],
      mcpServers: [
        {
          id: 'review-kit-gh',
          name: 'gh',
          transport: {type: 'stdio', command: 'gh-mcp', args: [], env: {}},
          toReview: false,
          onInTrees: 0,
        },
        {
          id: 'review-kit-docs',
          name: 'docs',
          transport: {type: 'http', url: 'https://docs.test/mcp', headers: {}},
          toReview: false,
          onInTrees: 0,
        },
      ],
      unsupported: ['Hooks, which never run'],
      missing: false,
    })
    expect(skillsTold()).toEqual([{folders: [], plugins: [plugin]}])
    expect(libraries()).toEqual([[]])
    expect(mcpChecks).toEqual([
      {provider: 'claude', serverIds: ['review-kit-gh', 'review-kit-docs']},
      {provider: 'chatgpt', serverIds: ['review-kit-gh', 'review-kit-docs']},
    ])

    const after = await createTree()

    expect(after).toMatchObject({
      pluginSkills: [{pluginId: plugin.id, name: 'review'}],
      mcpServerIds: ['review-kit-gh', 'review-kit-docs'],
    })
    expect(before).toMatchObject({pluginSkills: [], mcpServerIds: []})
    expect(await send({type: 'plugin.add', folder})).toMatchObject({
      ok: false,
      error: {message: 'That Plugin is already in the library.'},
    })
  })

  it('refuses a folder that isn’t one Plugin, in plain words', async () => {
    const folder = newFolder('market')
    writeFile(path.join(folder, '.claude-plugin', 'marketplace.json'), '{}')

    expect(await send({type: 'plugin.add', folder})).toMatchObject({
      ok: false,
      error: {
        message:
          'This folder holds several Plugins. Add the folder of one of them instead.',
      },
    })
  })

  it('switches a Plugin on in a Tree whole, or one Skill at a time, checking the servers it switches on', async () => {
    const tree = await createTree()
    const folder = newFolder('review-kit')
    writePlugin(folder, reviewServers)
    const plugin = await addPlugin(folder)
    mcpChecks = []

    const on = await skillSwitched({
      type: 'tree.set-plugin',
      treeId: tree.id,
      pluginId: plugin.id,
      on: true,
    })

    expect(on).toMatchObject({clashes: []})
    expect(on.tree).toMatchObject({
      pluginSkills: [{pluginId: plugin.id, name: 'review'}],
      mcpServerIds: ['review-kit-gh', 'review-kit-docs'],
    })
    expect(mcpChecks).toEqual([
      {provider: 'claude', serverIds: ['review-kit-gh', 'review-kit-docs']},
      {provider: 'chatgpt', serverIds: ['review-kit-gh', 'review-kit-docs']},
    ])

    await sendPrompt(tree.id, null)

    const skillOff = await skillSwitched({
      type: 'tree.set-plugin-skill',
      treeId: tree.id,
      pluginId: plugin.id,
      name: 'review',
      on: false,
    })

    expect(skillOff.tree).toMatchObject({
      pluginSkills: [],
      mcpServerIds: ['review-kit-gh', 'review-kit-docs'],
    })

    const off = await skillSwitched({
      type: 'tree.set-plugin',
      treeId: tree.id,
      pluginId: plugin.id,
      on: false,
    })

    expect(off.tree).toMatchObject({pluginSkills: [], mcpServerIds: []})
    expect(sentSkills()).toEqual([
      {
        skills: [
          {
            name: 'review',
            folder: path.join(folder, 'skills', 'review'),
            plugin: 'Review Kit',
          },
        ],
        skillRoots: [path.join(folder, 'skills', 'review')],
        mcpServers: ['review-kit-gh', 'review-kit-docs'],
      },
    ])
  })

  it('keeps its Skills switched on when it’s switched on while its folder can’t be read', async () => {
    const folder = newFolder('review-kit')
    writePlugin(folder, reviewServers)
    const plugin = await addPlugin(folder)
    const tree = await createTree()
    fs.rmSync(folder, {recursive: true})

    const on = await skillSwitched({
      type: 'tree.set-plugin',
      treeId: tree.id,
      pluginId: plugin.id,
      on: true,
    })

    expect(on.tree.pluginSkills).toEqual([
      {pluginId: plugin.id, name: 'review'},
    ])
  })

  it('keeps a changed or new local server off everywhere until its change is accepted, and checks a changed remote one again', async () => {
    const folder = newFolder('review-kit')
    writePlugin(folder, reviewServers)
    const plugin = await addPlugin(folder)
    const tree = await createTree()
    published = []
    mcpChecks = []

    writePlugin(folder, {
      gh: {command: 'gh-mcp', args: ['--write']},
      docs: {type: 'http', url: 'https://docs.test/v2'},
      lint: {command: 'lint-mcp'},
    })

    const {reply} = await sendPrompt(tree.id, null)
    answer(tree.id, reply.id)

    expect(mcpChecks).toEqual([
      {provider: 'claude', serverIds: ['review-kit-docs']},
      {provider: 'chatgpt', serverIds: ['review-kit-docs']},
    ])

    expect(
      hostCommands.flatMap(command =>
        command.type === 'reply.start' ? command.request.mcpServers : []
      )
    ).toEqual([
      {
        id: 'review-kit-docs',
        transport: {type: 'http', url: 'https://docs.test/v2', headers: {}},
      },
    ])
    expect(skillsTold().at(-1)?.plugins[0]?.mcpServers).toMatchObject([
      {id: 'review-kit-gh', toReview: true},
      {id: 'review-kit-docs', toReview: false},
      {id: 'review-kit-lint', toReview: true},
    ])
    expect(mcp.library.inUse().map(server => server.id)).toEqual([
      'review-kit-docs',
    ])

    mcpChecks = []

    const accepted = PluginEntrySchema.parse(
      await value({type: 'plugin.accept-changes', id: plugin.id})
    )

    expect(accepted.mcpServers.map(server => server.toReview)).toEqual([
      false,
      false,
      false,
    ])
    expect(mcpChecks).toEqual([
      {provider: 'claude', serverIds: ['review-kit-gh', 'review-kit-lint']},
      {provider: 'chatgpt', serverIds: ['review-kit-gh', 'review-kit-lint']},
    ])

    await sendPrompt(tree.id, reply.id)

    expect(sentSkills().map(sent => sent.mcpServers)).toEqual([
      ['review-kit-docs'],
      ['review-kit-gh', 'review-kit-docs', 'review-kit-lint'],
    ])
  })

  it('deletes a server gone from the Plugin’s folder, telling each Tree that had it', async () => {
    const folder = newFolder('review-kit')
    writePlugin(folder, reviewServers)
    await addPlugin(folder)
    const tree = await createTree()
    published = []

    writePlugin(folder, {docs: reviewServers.docs})

    const library = SkillLibrarySchema.parse(
      await value({type: 'skills.rescan'})
    )

    expect(library.plugins[0]?.mcpServers.map(server => server.id)).toEqual([
      'review-kit-docs',
    ])
    expect(changed()).toEqual([{...tree, mcpServerIds: ['review-kit-docs']}])
  })

  it('keeps its servers out of the MCP library, which can’t edit or delete them, while a Tree still switches them', async () => {
    const folder = newFolder('review-kit')
    writePlugin(folder, reviewServers)
    await addPlugin(folder)
    const tree = await createTree()

    expect(mcp.library.list()).toEqual({entries: []})

    const outcomes = await Promise.all([
      send({
        type: 'mcp-server.update',
        id: 'review-kit-docs',
        name: 'Docs',
        transport: linearServer,
      }),
      send({
        type: 'mcp-server.set-on-in-new-trees',
        id: 'review-kit-docs',
        on: false,
      }),
      send({type: 'mcp-server.delete', id: 'review-kit-docs'}),
    ])

    expect(outcomes).toEqual(
      outcomes.map(() => ({
        ok: false,
        error: {
          code: 'not-found',
          message: 'That MCP server is no longer in the library.',
        },
      }))
    )
    expect(
      (await setMcpServer(tree.id, 'review-kit-docs', false)).mcpServerIds
    ).toEqual(['review-kit-gh'])
  })

  it('deletes a Plugin with its servers and switches, telling each Tree that had them', async () => {
    const folder = newFolder('review-kit')
    writePlugin(folder, reviewServers)
    const plugin = await addPlugin(folder)
    const tree = await createTree()
    const other = await createTree()
    await value({
      type: 'tree.set-plugin',
      treeId: other.id,
      pluginId: plugin.id,
      on: false,
    })
    published = []

    expect(await value({type: 'plugin.delete', id: plugin.id})).toEqual({})
    expect(changed()).toEqual([
      {...tree, pluginSkills: [], mcpServerIds: [], wholePluginIds: []},
    ])
    expect(skillsTold()).toEqual([{folders: [], plugins: []}])
    expect(
      await send({type: 'plugin.accept-changes', id: plugin.id})
    ).toMatchObject({ok: false, error: {code: 'not-found'}})
  })

  it('names a Plugin’s Skills after it when it has a manifest, so they clash with no library Skill, while a Plugin’s with none clash like a library Skill', async () => {
    const library = newFolder('library')
    writeSkill(path.join(library, 'review'), 'review')
    const folder = newFolder('review-kit')
    writePlugin(folder, {})
    const bare = newFolder('bare')
    writeSkill(path.join(bare, 'skills', 'Review'), 'Review')
    const entry = await addSkillFolder(library)
    const kit = await addPlugin(folder)
    const plain = await addPlugin(bare)

    expect(plain).toMatchObject({name: 'bare', namespaced: false})

    const tree = await createTree()

    expect(tree.folderSkills).toEqual([folderSkill(entry, 'review')])
    expect(tree.pluginSkills).toEqual([{pluginId: kit.id, name: 'review'}])

    const on = await skillSwitched({
      type: 'tree.set-plugin-skill',
      treeId: tree.id,
      pluginId: plain.id,
      name: 'Review',
      on: true,
    })

    expect(on.clashes).toEqual([
      {
        name: 'review',
        on: {type: 'plugin', name: 'bare', folder: bare},
        off: {type: 'folder', folder: library},
      },
    ])
    expect(on.tree.folderSkills).toEqual([])

    await sendPrompt(tree.id, null)

    expect(sentSkills().map(sent => sent.skills)).toEqual([
      [
        {
          name: 'review',
          folder: path.join(folder, 'skills', 'review'),
          plugin: 'Review Kit',
        },
        {
          name: 'Review',
          folder: path.join(bare, 'skills', 'Review'),
          plugin: null,
        },
      ],
    ])
  })

  it('switches a Plugin on whole but for each Skill Claude would call as one already on, which it leaves off and names, as for two Plugins whose names map to one name on Claude', async () => {
    const first = newFolder('first-kit')
    writePlugin(first, {})
    const second = newFolder('second-kit')
    writePlugin(second, {})
    writeFile(
      path.join(second, '.claude-plugin', 'plugin.json'),
      JSON.stringify({name: 'review-kit'})
    )
    writeSkill(path.join(second, 'skills', 'lint'), 'lint')
    const earlier = await addPlugin(first)
    const later = await addPlugin(second)
    const tree = await createTree()

    expect(tree.pluginSkills).toEqual([
      {pluginId: earlier.id, name: 'review'},
      {pluginId: later.id, name: 'lint'},
    ])

    const whole = await skillSwitched({
      type: 'tree.set-plugin',
      treeId: tree.id,
      pluginId: later.id,
      on: true,
    })

    expect(whole.clashes).toEqual([
      {
        name: 'review-kit:review',
        on: {type: 'plugin', name: 'Review Kit', folder: first},
        off: {type: 'plugin', name: 'review-kit', folder: second},
      },
    ])
    expect(whole.tree.pluginSkills).toEqual(tree.pluginSkills)
  })

  it('follows its manifest’s name, or its going, at the next rescan', async () => {
    const folder = newFolder('review-kit')
    writePlugin(folder, {})
    await addPlugin(folder)

    writeFile(
      path.join(folder, '.claude-plugin', 'plugin.json'),
      JSON.stringify({name: 'Lint Kit'})
    )

    const renamed = SkillLibrarySchema.parse(
      await value({type: 'skills.rescan'})
    )

    fs.rmSync(path.join(folder, '.claude-plugin'), {recursive: true})

    const bare = SkillLibrarySchema.parse(await value({type: 'skills.rescan'}))

    expect(renamed.plugins).toMatchObject([
      {name: 'Lint Kit', namespaced: true},
    ])
    expect(bare.plugins).toMatchObject([
      {name: 'review-kit', namespaced: false},
    ])
  })

  it('switches off, at the rescan that sees a manifest change give two Skills on in a Tree one name, the one added later in each such Tree, before a Reply loads them, and says so once', async () => {
    const folder = newFolder('review-kit')
    writePlugin(folder, {})
    const library = newFolder('library')
    writeSkill(path.join(library, 'review'), 'review')
    await addPlugin(folder)
    clock = new Date('2026-10-19T13:00:00.000Z')
    const entry = await addSkillFolder(library)
    const first = await createTree()
    const second = await createTree()
    const apart = await createTree()
    await value({
      type: 'tree.set-skill',
      treeId: apart.id,
      folderId: entry.id,
      name: 'review',
      on: false,
    })
    published = []

    fs.rmSync(path.join(folder, '.claude-plugin'), {recursive: true})
    await sendPrompt(first.id, null)

    expect(sentSkills().map(sent => sent.skills)).toEqual([
      [
        {
          name: 'review',
          folder: path.join(folder, 'skills', 'review'),
          plugin: null,
        },
      ],
    ])
    expect(
      Object.fromEntries(
        (await listed()).map(tree => [tree.id, tree.folderSkills.length])
      )
    ).toEqual({[first.id]: 0, [second.id]: 0, [apart.id]: 0})
    expect(new Set(changed().map(tree => tree.id))).toEqual(
      new Set([first.id, second.id])
    )
    expect(clashesTold()).toEqual([
      {
        name: 'review',
        on: {type: 'plugin', name: 'review-kit', folder},
        off: {type: 'folder', folder: library},
      },
    ])
  })

  it('switches a Skill the Plugin gains on, at the rescan that finds it, in each Tree with the Plugin on whole, and leaves it off, saying so once, where a Skill with its name is on or only some of its parts are', async () => {
    const folder = newFolder('kit')
    writeSkill(path.join(folder, 'skills', 'review'), 'review')
    writeFile(
      path.join(folder, '.mcp.json'),
      JSON.stringify({mcpServers: {docs: reviewServers.docs}})
    )
    const library = newFolder('library')
    writeSkill(path.join(library, 'lint'), 'lint')
    const plugin = await addPlugin(folder)
    const entry = await addSkillFolder(library)
    const whole = await createTree()
    const clashing = await createTree()
    const partly = await createTree()

    for (const tree of [whole, partly]) {
      await value({
        type: 'tree.set-skill',
        treeId: tree.id,
        folderId: entry.id,
        name: 'lint',
        on: false,
      })
    }

    await value({
      type: 'tree.set-plugin-skill',
      treeId: partly.id,
      pluginId: plugin.id,
      name: 'review',
      on: false,
    })
    published = []

    writeSkill(path.join(folder, 'skills', 'lint'), 'lint')
    await value({type: 'skills.rescan'})
    const told = {clashes: clashesTold(), newParts: newPartsTold()}
    await value({type: 'skills.rescan'})

    expect(changed().map(tree => tree.id)).toEqual([whole.id])
    expect(
      Object.fromEntries(
        (await listed()).map(tree => [
          tree.id,
          {
            skills: tree.pluginSkills.map(ref => ref.name),
            whole: tree.wholePluginIds,
          },
        ])
      )
    ).toEqual({
      [whole.id]: {skills: ['lint', 'review'], whole: [plugin.id]},
      [clashing.id]: {skills: ['review'], whole: [plugin.id]},
      [partly.id]: {skills: [], whole: []},
    })
    expect(told).toEqual({
      clashes: [
        {
          name: 'lint',
          on: {type: 'folder', folder: library},
          off: {type: 'plugin', name: 'kit', folder},
        },
      ],
      newParts: [{plugin: 'kit', type: 'skill', name: 'lint'}],
    })
    expect({clashes: clashesTold(), newParts: newPartsTold()}).toEqual(told)
  })

  it('gives a server the Plugin gains its switch in each Tree with the Plugin on whole, so accepting it turns it on there, and leaves it off, saying so, where only some of its parts are on', async () => {
    const folder = newFolder('review-kit')
    writePlugin(folder, reviewServers)
    const plugin = await addPlugin(folder)
    const whole = await createTree()
    const partly = await createTree()
    await setMcpServer(partly.id, 'review-kit-docs', false)
    published = []

    writePlugin(folder, {...reviewServers, lint: {command: 'lint-mcp'}})

    const rescanned = SkillLibrarySchema.parse(
      await value({type: 'skills.rescan'})
    )

    expect(rescanned.plugins[0]?.mcpServers).toMatchObject([
      {id: 'review-kit-gh', toReview: false, onInTrees: 2},
      {id: 'review-kit-docs', toReview: false, onInTrees: 1},
      {id: 'review-kit-lint', toReview: true, onInTrees: 1},
    ])
    expect(changed().map(tree => tree.id)).toEqual([whole.id])
    expect(newPartsTold()).toEqual([
      {plugin: 'Review Kit', type: 'mcp-server', name: 'lint'},
    ])

    await value({type: 'plugin.accept-changes', id: plugin.id})
    await sendPrompt(whole.id, null)
    await sendPrompt(partly.id, null)

    expect(sentMcpServers()).toEqual([
      ['review-kit-gh', 'review-kit-docs', 'review-kit-lint'],
      ['review-kit-gh'],
    ])
  })

  it('tells every window the library again as a Plugin holding a server for review is switched in a Tree, counting the Trees accepting it turns it on in', async () => {
    const folder = newFolder('review-kit')
    writePlugin(folder, reviewServers)
    const plugin = await addPlugin(folder)
    const tree = await createTree()
    writePlugin(folder, {...reviewServers, lint: {command: 'lint-mcp'}})
    await value({type: 'skills.rescan'})
    published = []

    await value({
      type: 'tree.set-plugin',
      treeId: tree.id,
      pluginId: plugin.id,
      on: false,
    })

    expect(
      skillsTold().map(library =>
        library.plugins[0]?.mcpServers.map(server => server.onInTrees)
      )
    ).toEqual([[0, 0, 0]])
  })

  it('keeps a Plugin on whole in a Tree while a Skill on there with one of its Skills’ names keeps that one off, forgets it when that one is switched off all the same, and records it on whole once each part is on or kept off so', async () => {
    const folder = newFolder('kit')
    writeSkill(path.join(folder, 'skills', 'review'), 'review')
    writeFile(
      path.join(folder, '.mcp.json'),
      JSON.stringify({mcpServers: {docs: reviewServers.docs}})
    )
    const library = newFolder('library')
    writeSkill(path.join(library, 'review'), 'review')
    const plugin = await addPlugin(folder)
    const entry = await addSkillFolder(library)
    const tree = await createTree()

    expect(tree.wholePluginIds).toEqual([plugin.id])

    const clashed = await skillSwitched({
      type: 'tree.set-skill',
      treeId: tree.id,
      folderId: entry.id,
      name: 'review',
      on: true,
    })

    expect(clashed.tree).toMatchObject({
      pluginSkills: [],
      wholePluginIds: [plugin.id],
    })

    const keptOff = await skillSwitched({
      type: 'tree.set-plugin-skill',
      treeId: tree.id,
      pluginId: plugin.id,
      name: 'review',
      on: false,
    })

    expect(keptOff.tree.wholePluginIds).toEqual([])
    expect(
      (await setMcpServer(tree.id, 'kit-docs', false)).wholePluginIds
    ).toEqual([])
    expect(
      (await setMcpServer(tree.id, 'kit-docs', true)).wholePluginIds
    ).toEqual([plugin.id])
  })

  it('forgets a Plugin is on whole in a Tree when it or one of its parts is switched off there, and records it again when it’s switched on whole or part by part', async () => {
    const folder = newFolder('review-kit')
    writePlugin(folder, reviewServers)
    const plugin = await addPlugin(folder)
    const tree = await createTree()

    const skill = {
      type: 'tree.set-plugin-skill',
      treeId: tree.id,
      pluginId: plugin.id,
      name: 'review',
    } as const

    const server = {
      type: 'tree.set-mcp-server',
      treeId: tree.id,
      serverId: 'review-kit-gh',
    } as const

    const whole = {
      type: 'tree.set-plugin',
      treeId: tree.id,
      pluginId: plugin.id,
    } as const

    expect([
      await wholeAfter({...skill, on: false}),
      await wholeAfter({...skill, on: true}),
      await wholeAfter({...server, on: false}),
      await wholeAfter({...whole, on: true}),
      await wholeAfter({...whole, on: false}),
      await wholeAfter({...server, on: true}),
      await wholeAfter({...skill, on: true}),
      await wholeAfter({
        type: 'tree.set-mcp-server',
        treeId: tree.id,
        serverId: 'review-kit-docs',
        on: true,
      }),
    ]).toEqual([[], [plugin.id], [], [plugin.id], [], [], [], [plugin.id]])
  })

  it('keeps a clash a rescan settled until a window hears of it, at the next rescan', async () => {
    const folder = newFolder('review-kit')
    writePlugin(folder, {})
    const library = newFolder('library')
    writeSkill(path.join(library, 'review'), 'review')
    await addPlugin(folder)
    clock = new Date('2026-10-19T13:00:00.000Z')
    await addSkillFolder(library)
    const tree = await createTree()
    const other = await createTree()

    windowsOpen = false
    fs.rmSync(path.join(folder, '.claude-plugin'), {recursive: true})
    await sendPrompt(tree.id, null)
    windowsOpen = true
    await sendPrompt(other.id, null)
    const told = clashesTold()
    await value({type: 'skills.rescan'})

    expect(told).toEqual([
      {
        name: 'review',
        on: {type: 'plugin', name: 'review-kit', folder},
        off: {type: 'folder', folder: library},
      },
    ])
    expect(clashesTold()).toEqual(told)
  })
})
