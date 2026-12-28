import type {Command, ReportRequest} from '@uz/contract/commands'
import type {AppEvent} from '@uz/contract/events'
import type {HostCommand} from '@uz/contract/host'
import type {
  McpImportResult,
  McpServerConfig,
  McpTransport,
} from '@uz/contract/mcp-servers'
import type {ProviderId} from '@uz/contract/providers'
import type {StorageTarget} from '@uz/contract/storage'
import type {TreeTools} from '@uz/contract/tools'

import {createAdminAsks} from '#modules/admin-asks/main'
import {OwnFilesUnreadable} from '#modules/archives/main'
import {createAttachments} from '#modules/attachments/main'
import {createConnections} from '#modules/connections/main'
import {openDatabase} from '#modules/database/main'
import {startDiagnostics} from '#modules/diagnostics/main'
import {createLayout} from '#modules/layout/main'
import {createMcp, createMcpServers} from '#modules/mcp-servers/main'
import {createReportReader, createReports} from '#modules/reports/main'
import {createSearch} from '#modules/search/main'
import {createSettings} from '#modules/settings/main'
import {createSkills} from '#modules/skills/main'
import {createSystemPrompts} from '#modules/system-prompts/main'
import {createThemes} from '#modules/themes/main'
import {createTreeRows, createTrees} from '#modules/trees/main'
import {createTurns} from '#modules/turns/main'
import {createUpdates} from '#modules/updates/main'
import {fromPartial} from '@total-typescript/shoehorn'
import {
  AttachmentAddResult,
  PromptSendResult,
  ThemeImportResult,
  TreeListResult,
  TreeTurnsResult,
} from '@uz/contract/commands'
import {DiagnosticsExportSchema} from '@uz/contract/diagnostics'
import {DEFAULT_LAYOUT} from '@uz/contract/layout'
import {McpServerLibrarySchema} from '@uz/contract/mcp-servers'
import {ReportSchema} from '@uz/contract/reports'
import {NO_SEARCH_FILTERS} from '@uz/contract/search'
import {
  OwnSkillSchema,
  PluginEntrySchema,
  SkillClashSchema,
  SkillFolderEntrySchema,
  SkillLibrarySchema,
} from '@uz/contract/skills'
import {PRESETS, SystemPromptEntrySchema} from '@uz/contract/system-prompts'
import {DEFAULT_TREE_TOOLS} from '@uz/contract/tools'
import {
  CollectionSchema,
  TREE_TITLE_MAX_LENGTH,
  TreeSchema,
} from '@uz/contract/trees'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'
import {z} from 'zod'

import {dispatchCommand} from './main'

const migrationsFolder = path.resolve(import.meta.dirname, '../../../drizzle')
const trusted = {isTopLevelAppFrame: true}
const picked = {provider: 'claude', model: 'fake'} as const

let connections: ReturnType<typeof createConnections>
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
let cleanedAfter: StorageTarget[]
let mcpSignIns: {provider: ProviderId; server: McpServerConfig}[]
let mcpSignInsCanceled: {provider: ProviderId; serverId: string}[]
let mcpChecks: {provider: ProviderId; serverIds: string[]}[]
let readyProviders: ProviderId[]
let mcp: ReturnType<typeof createMcp>
let imported: McpImportResult
let pickedFolder: string | null
let pickerLabels: string[]
let ownFolder: string | null
let diagnostics: ReturnType<typeof startDiagnostics>
let copied: string[]
let saveAs: string | null
let offeredNames: string[]
let relayed: string[]

beforeEach(async () => {
  mcpSignIns = []
  mcpSignInsCanceled = []
  mcpChecks = []
  readyProviders = ['claude', 'chatgpt']
  imported = {servers: [], dropped: [], file: null}
  pickedFolder = null
  pickerLabels = []
  ownFolder = null
  treeHasFiles = false
  linkOutcome = 'canceled'
  linkRequests = []
  shownFiles = []
  unwatchedTrees = []
  cleanedAfter = []
  downloadsAgain = 0
  const db = openDatabase({file: ':memory:', migrationsFolder})
  attachmentsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-commands-'))
  clock = new Date('2026-10-19T12:00:00.000Z')
  copied = []
  saveAs = null
  offeredNames = []
  relayed = []

  diagnostics = startDiagnostics({
    folder: path.join(attachmentsDir, 'logs'),
    about: {
      appVersion: '1.2.0',
      electronVersion: '45.4.1',
      platform: 'darwin',
      arch: 'arm64',
    },
    roots: [],
    now,
  })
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

  const reportReader = createReportReader({
    db,
    tree: id => trees.get(id),
    settings: () => settings.read(),
  })

  diagnostics.readFrom(reportReader)

  deps = {
    now,
    trees,
    adminAsks: createAdminAsks({publish, newId: () => crypto.randomUUID()}),
    turns: createTurns({
      db,
      publish,
      hosts: {
        ready: provider => provider === 'claude',
        signedOut: () => false,
        wontStart: () => false,
        send: sendToHost,
      },
      vendorProgramFor: () => ({program: null, configDir: '/claude'}),
      workingCopyFor: ({treeId: id}) => ({
        id,
        folder: ownFolder ?? `/trees/${id}`,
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
      toolLibrariesFor: (treeId, workingCopy) =>
        skills.forReply(treeId, workingCopy),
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
      threadFolder: () => ownFolder,
      lackingSpaceFor: async () => null,
      stopWorkingInFolder: async () => undefined,
      setFolderSync: () => undefined,
    },
    connections: (connections = createConnections({
      db,
      hosts: {
        connect: () => undefined,
        send: sendToHost,
        stop: () => undefined,
        signOut: async () => undefined,
        readUsage: async () => undefined,
      },
      replies: {
        runningOn: provider => deps.turns.runningOn(provider),
        stopAllOn: (provider, why) => deps.turns.stopAllOn(provider, why),
      },
      removeFiles: async () => undefined,
      async *downloadProgram() {},
      publish,
      requestFor: provider =>
        provider === 'claude' ? {program: null, configDir: '/claude'} : null,
      openExternal: () => undefined,
      now,
      onReady: () => undefined,
    })),
    attachments: createAttachments({
      db,
      dir: attachmentsDir,
      links: `${attachmentsDir}-trees`,
      droppedPath: () => null,
      extract: async () => ({type: 'unsupported'}),
    }),
    exports: fromPartial({}),
    archives: fromPartial({}),
    restore: fromPartial({}),
    summaries: fromPartial({}),
    storage: fromPartial({
      deleting: <T>(target: StorageTarget, remove: () => T) => {
        cleanedAfter.push(target)

        return remove()
      },
    }),
    images: {
      load: async url => {
        loaded.push(url)

        return {dataUrl: 'data:image/png;base64,iVBORw0KGgo='}
      },
    },
    settings,
    systemPrompts: createSystemPrompts(db, settings),
    themes: createThemes(db, {pickSaveFile: async () => null}),
    mcpServers: createMcpServers(db),
    mcp: {...mcp, import: async () => imported},
    skills,
    layout: createLayout(db),
    search: createSearch(db),
    downloadGitAgain: () => {
      downloadsAgain += 1
    },
    diagnostics,
    reports: createReports({
      entries: () => diagnostics.entries(),
      about: diagnostics.about,
      shellGeneration: 3,
      reader: reportReader,
      vendorVersion: () => '2.1.307',
      channel: () => ({
        relay: 'https://relay.example.workers.dev/reports',
        repo: 'qodesmith/unimatrix-zero',
        issuesOpen: true,
      }),
      fetch: async url => {
        relayed.push(url)

        return Response.json({issue: 41})
      },
      isOnline: () => true,
      now,
      newId: () => crypto.randomUUID(),
      clipboard: {writeText: async () => undefined},
      lastCommand: () => diagnostics.lastCommand(),
      sentFile: path.join(attachmentsDir, 'sent-reports.json'),
      fixed: () => [],
    }),
    updates: createUpdates({
      find: async () => ({update: null, needsReinstall: false}),
      checksOn: () => false,
      onChange: () => undefined,
      restart: () => undefined,
      every: () => undefined,
    }),
    whatsNew: {current: () => null, shown() {}, close() {}},
    desktop: {
      pickSaveFile: async name => {
        offeredNames.push(name)

        return saveAs
      },
    },
    clipboard: {
      writeText: async text => {
        copied.push(text)
      },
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
      value: {trees: [renamed], collections: []},
    })
  })

  it('finds a Tree by the title it was renamed to', async () => {
    const tree = await createTree()
    await send({type: 'tree.rename', treeId: tree.id, title: 'Trip planning'})

    expect(
      await send({
        type: 'search.trees',
        query: 'trip',
        filters: NO_SEARCH_FILTERS,
        sort: 'best',
      })
    ).toMatchObject({
      ok: true,
      value: {hits: [{treeId: tree.id, titleMatch: true}]},
    })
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
    clock = new Date('2026-10-22T12:00:00.000Z')
    const newest = await createTree()

    expect((await listed()).map(tree => tree.id)).toEqual([
      newest.id,
      older.id,
      newer.id,
    ])
  })

  it('cleans up after a deleted Prompt and tells every window', async () => {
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

    expect(cleanedAfter).toEqual([
      {kind: 'prompt', treeId: tree.id, promptId: next.prompt.id},
    ])
    expect(changed().at(-1)).toMatchObject({id: tree.id, lastActiveAt})
    expect((await listed())[0]?.lastActiveAt).toBe(lastActiveAt)
  })

  it('has an unseen failure once a Reply fails as its host crashes, until the Tree is opened', async () => {
    const tree = await createTree()
    await sendPrompt(tree.id, null)
    deps.turns.hostCrashed('claude')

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
  })

  it('has an unseen failure when the host can’t be reached', async () => {
    const tree = await createTree()
    hostReachable = false
    await sendPrompt(tree.id, null)

    expect((await listed())[0]?.unseenFailure).toBe(true)
  })
})

describe('deleting Trees', () => {
  it('deletes several with their Turns, stops watching their folders, cleans up after them and tells every window, skipping one already gone', async () => {
    const [first, second, gone, kept] = [
      await createTree(),
      await createTree(),
      await createTree(),
      await createTree(),
    ]

    const root = await sendPrompt(first.id, null)
    answer(first.id, root.reply.id)
    await sendPrompt(first.id, root.reply.id)
    await send({type: 'trees.delete', treeIds: [gone.id]})
    published = []
    unwatchedTrees = []
    cleanedAfter = []

    expect(
      await send({
        type: 'trees.delete',
        treeIds: [first.id, gone.id, second.id],
      })
    ).toEqual({ok: true, value: {}})
    expect(cleanedAfter).toEqual([
      {kind: 'trees', treeIds: [first.id, second.id]},
    ])
    expect(published.filter(event => event.type === 'TREE_DELETED')).toEqual([
      {type: 'TREE_DELETED', treeId: first.id},
      {type: 'TREE_DELETED', treeId: second.id},
    ])
    expect((await listed()).map(tree => tree.id)).toEqual([kept.id])
    expect(deps.turns.list(first.id)).toEqual({prompts: [], replies: []})
    expect(unwatchedTrees).toEqual([first.id, second.id])
  })

  it('ends each Reply streaming in each Tree, asks its host to stop, and deletes them at once', async () => {
    const one = await createTree()
    const other = await createTree()
    const root = await sendPrompt(one.id, null)
    answer(one.id, root.reply.id)
    const first = await sendPrompt(one.id, root.reply.id)
    const second = await sendPrompt(other.id, null)
    hostCommands = []

    expect(
      await send({type: 'trees.delete', treeIds: [one.id, other.id]})
    ).toEqual({ok: true, value: {}})
    expect(hostCommands).toEqual([
      {type: 'reply.stop', replyId: first.reply.id},
      {type: 'reply.stop', replyId: second.reply.id},
    ])
    expect(published.slice(-4)).toEqual([
      {
        type: 'RUN_FINISHED',
        treeId: one.id,
        replyId: first.reply.id,
        status: 'stopped',
      },
      {type: 'TREE_DELETED', treeId: one.id},
      {
        type: 'RUN_FINISHED',
        treeId: other.id,
        replyId: second.reply.id,
        status: 'stopped',
      },
      {type: 'TREE_DELETED', treeId: other.id},
    ])
    expect(await listed()).toEqual([])
  })

  it('says the Tree no longer exists, in words the user understands, when every one is gone', async () => {
    const tree = await createTree()
    await send({type: 'trees.delete', treeIds: [tree.id]})
    published = []

    expect(await send({type: 'trees.delete', treeIds: [tree.id]})).toEqual({
      ok: false,
      error: {code: 'not-found', message: 'That Tree no longer exists.'},
    })
    expect(published).toEqual([])
  })
})

async function createCollection(name: string) {
  const outcome = await send({type: 'collection.create', name})

  if (!outcome.ok) throw new Error(outcome.error.message)

  return CollectionSchema.parse(outcome.value)
}

function collectionOf(trees: {id: string; collectionId: string | null}[]) {
  return Object.fromEntries(trees.map(tree => [tree.id, tree.collectionId]))
}

async function listedCollections() {
  const outcome = await send({type: 'tree.list'})

  if (!outcome.ok) throw new Error(outcome.error.message)

  return TreeListResult.parse(outcome.value).collections
}

describe('Collections', () => {
  it('creates a Collection, trimmed, tells every window, and lists them by name whatever the case', async () => {
    const work = await createCollection('  work ')
    const home = await createCollection('Home')
    const archive = await createCollection('archive')

    expect(work).toEqual({
      id: work.id,
      name: 'work',
      createdAt: '2026-10-19T12:00:00.000Z',
    })
    expect(published.at(-1)).toEqual({
      type: 'COLLECTIONS_CHANGED',
      collections: [archive, home, work],
    })
    expect(await listedCollections()).toEqual([archive, home, work])
  })

  it('renames a Collection, trimmed, and tells every window', async () => {
    const work = await createCollection('Work')
    const home = await createCollection('Home')

    const outcome = await send({
      type: 'collection.rename',
      collectionId: work.id,
      name: ' Errands ',
    })

    const renamed = {...work, name: 'Errands'}

    expect(outcome).toEqual({ok: true, value: renamed})
    expect(published.at(-1)).toEqual({
      type: 'COLLECTIONS_CHANGED',
      collections: [renamed, home],
    })
  })

  it('refuses to rename a Collection that is gone, in words the user understands', async () => {
    const work = await createCollection('Work')
    await send({type: 'collection.delete', collectionId: work.id})
    const count = published.length

    expect(
      await send({
        type: 'collection.rename',
        collectionId: work.id,
        name: 'Errands',
      })
    ).toEqual({
      ok: false,
      error: {code: 'not-found', message: 'That Collection no longer exists.'},
    })
    expect(published).toHaveLength(count)
    expect(await listedCollections()).toEqual([])
  })
})

describe('deleting a Collection', () => {
  it('puts its Trees back at the top level, keeping them and their Turns, and tells every window', async () => {
    const work = await createCollection('Work')
    const home = await createCollection('Home')

    const [first, second, elsewhere] = [
      await createTree(),
      await createTree(),
      await createTree(),
    ]

    const root = await sendPrompt(first.id, null)
    await send({
      type: 'trees.move-to-collection',
      treeIds: [first.id, second.id],
      collectionId: work.id,
    })
    await send({
      type: 'trees.move-to-collection',
      treeIds: [elsewhere.id],
      collectionId: home.id,
    })
    published = []

    expect(
      await send({type: 'collection.delete', collectionId: work.id})
    ).toEqual({ok: true, value: {}})
    expect(published[0]).toEqual({
      type: 'COLLECTIONS_CHANGED',
      collections: [home],
    })
    expect(collectionOf(changed())).toEqual({
      [first.id]: null,
      [second.id]: null,
    })
    expect(published).toHaveLength(3)
    expect(collectionOf(await listed())).toEqual({
      [first.id]: null,
      [second.id]: null,
      [elsewhere.id]: home.id,
    })
    expect(deps.turns.list(first.id).prompts).toEqual([root.prompt])
  })

  it('refuses to delete a Collection that is gone, in words the user understands', async () => {
    const work = await createCollection('Work')
    await send({type: 'collection.delete', collectionId: work.id})
    published = []

    expect(
      await send({type: 'collection.delete', collectionId: work.id})
    ).toEqual({
      ok: false,
      error: {code: 'not-found', message: 'That Collection no longer exists.'},
    })
    expect(published).toEqual([])
  })
})

describe('moving Trees to a Collection', () => {
  it('moves several Trees and tells every window of each one whose Collection changed, skipping one already gone', async () => {
    const work = await createCollection('Work')

    const [first, second, already, gone] = [
      await createTree(),
      await createTree(),
      await createTree(),
      await createTree(),
    ]

    await send({
      type: 'trees.move-to-collection',
      treeIds: [already.id],
      collectionId: work.id,
    })
    await send({type: 'trees.delete', treeIds: [gone.id]})
    published = []

    expect(
      await send({
        type: 'trees.move-to-collection',
        treeIds: [first.id, gone.id, already.id, second.id],
        collectionId: work.id,
      })
    ).toEqual({ok: true, value: {}})
    expect(published).toEqual([
      {type: 'TREE_CHANGED', tree: {...first, collectionId: work.id}},
      {type: 'TREE_CHANGED', tree: {...second, collectionId: work.id}},
    ])
    expect(collectionOf(await listed())).toEqual({
      [first.id]: work.id,
      [second.id]: work.id,
      [already.id]: work.id,
    })
  })

  it('moves a Tree out of its Collection, to another or to the top level', async () => {
    const work = await createCollection('Work')
    const home = await createCollection('Home')
    const tree = await createTree()
    await send({
      type: 'trees.move-to-collection',
      treeIds: [tree.id],
      collectionId: work.id,
    })

    await send({
      type: 'trees.move-to-collection',
      treeIds: [tree.id],
      collectionId: home.id,
    })
    expect((await listed())[0]?.collectionId).toBe(home.id)

    await send({
      type: 'trees.move-to-collection',
      treeIds: [tree.id],
      collectionId: null,
    })
    expect(published.at(-1)).toEqual({
      type: 'TREE_CHANGED',
      tree: {...tree, collectionId: null},
    })
    expect((await listed())[0]?.collectionId).toBeNull()
  })

  it('moves nothing to a Collection that is gone, and says so in words the user understands', async () => {
    const work = await createCollection('Work')
    const home = await createCollection('Home')
    const tree = await createTree()
    await send({
      type: 'trees.move-to-collection',
      treeIds: [tree.id],
      collectionId: home.id,
    })
    await send({type: 'collection.delete', collectionId: work.id})
    published = []

    expect(
      await send({
        type: 'trees.move-to-collection',
        treeIds: [tree.id],
        collectionId: work.id,
      })
    ).toEqual({
      ok: false,
      error: {code: 'not-found', message: 'That Collection no longer exists.'},
    })
    expect(published).toEqual([])
    expect((await listed())[0]?.collectionId).toBe(home.id)
  })
})

describe('Reply commands', () => {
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
    {type: 'tree-file.open', fileId, with: 'default-app'},
    {type: 'tree-file.reveal', fileId},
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

describe('working in a folder', () => {
  it('hands the Tree, Reply and folder on, then tells every window once the Tree works in the folder', async () => {
    const tree = await createTree()
    const replyId = crypto.randomUUID()
    linkOutcome = 'linked'

    expect(
      await send({
        type: 'tree.work-in-folder',
        treeId: tree.id,
        replyId,
        folder: '/Users/me/project',
      })
    ).toEqual({
      ok: true,
      value: {outcome: 'linked'},
    })
    expect(linkRequests).toEqual([
      {treeId: tree.id, replyId, folder: '/Users/me/project'},
    ])
    expect(published.at(-1)).toEqual({type: 'TREE_CHANGED', tree})
  })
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
})

function connectClaude() {
  connections.connect('claude')
  connections.applySignInUpdate('claude', {
    type: 'SIGN_IN_FINISHED',
    outcome: 'connected',
    account: {email: 'sam@example.com', plan: 'Max'},
  })
  connections.applyHostStatus('claude', 'ready')
}

describe('signing out of a Provider', () => {
  it('stops its running Replies saying why, and keeps it set up', async () => {
    connectClaude()
    const tree = await createTree()
    const {reply} = await sendPrompt(tree.id, null)

    expect(await send({type: 'provider.sign-out', provider: 'claude'})).toEqual(
      {ok: true, value: {}}
    )
    expect(
      await send({type: 'provider.running-replies', provider: 'claude'})
    ).toEqual({ok: true, value: {count: 0}})
    expect(published).toContainEqual({
      type: 'RUN_FINISHED',
      treeId: tree.id,
      replyId: reply.id,
      status: 'stopped',
      failure: {
        code: 'provider-signed-out',
        message: 'Stopped: you signed out of Claude',
      },
    })
    expect(connections.snapshot().providers[0]).toMatchObject({
      status: 'signed-out',
      signedOutBy: 'user',
    })
  })
})

describe('removing a Provider', () => {
  it('counts its running Replies, then stops them saying why', async () => {
    const tree = await createTree()
    const {reply} = await sendPrompt(tree.id, null)

    expect(
      await send({type: 'provider.running-replies', provider: 'claude'})
    ).toEqual({ok: true, value: {count: 1}})
    expect(await send({type: 'provider.remove', provider: 'claude'})).toEqual({
      ok: true,
      value: {},
    })
    expect(
      await send({type: 'provider.running-replies', provider: 'claude'})
    ).toEqual({ok: true, value: {count: 0}})
    expect(published).toContainEqual({
      type: 'RUN_FINISHED',
      treeId: tree.id,
      replyId: reply.id,
      status: 'stopped',
      failure: {
        code: 'provider-removed',
        message: 'Stopped: you removed Claude',
      },
    })
  })

  it('refuses to download its program again while its Replies run, leaving them running', async () => {
    connectClaude()
    const tree = await createTree()
    await sendPrompt(tree.id, null)

    expect(
      await send({type: 'provider.download-again', provider: 'claude'})
    ).toMatchObject({
      ok: false,
      error: {message: 'Stop Claude’s Replies first.'},
    })
    expect(
      await send({type: 'provider.running-replies', provider: 'claude'})
    ).toEqual({ok: true, value: {count: 1}})
  })

  it('refuses to sign out a Provider that isn’t signed in', async () => {
    expect(
      await send({type: 'provider.sign-out', provider: 'claude'})
    ).toMatchObject({ok: false, error: {message: 'Claude isn’t signed in.'}})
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
      subagents: false,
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

const OwnSkillsResult = z.strictObject({skills: z.array(OwnSkillSchema)})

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
          namespace: null,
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
        skills: [
          {name: 'pdf', folder: path.join(second, 'pdf'), namespace: null},
        ],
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
      [{name: 'pdf', folder: pdf, namespace: null}],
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

function ownSkillSwitch(
  name: string,
  on: boolean,
  at = `.agents/skills/${name}`
) {
  return {path: at, name, namespace: null, on}
}

async function treeNow(treeId: string) {
  return (await listed()).find(tree => tree.id === treeId)
}

async function ownListed(treeId: string, replyId: string | null = null) {
  return OwnSkillsResult.parse(
    await value({type: 'tree.own-skills', treeId, replyId})
  ).skills
}

describe('a Tree’s own Skills', () => {
  beforeEach(() => {
    ownFolder = newFolder('copy')
  })

  it('load on a Reply from the Working copy’s root, each on when first found, a .claude/skills one told to Codex as a root', async () => {
    const copy = newFolder('copy')
    writeSkill(path.join(copy, '.agents/skills/review'), 'review')
    writeSkill(path.join(copy, '.claude/skills/zip'), 'zip')
    const tree = await createTree()

    await sendPrompt(tree.id, null)

    expect(sentSkills()).toEqual([
      {
        skills: [
          {
            name: 'review',
            folder: path.join(copy, '.agents/skills/review'),
            namespace: null,
          },
          {
            name: 'zip',
            folder: path.join(copy, '.claude/skills/zip'),
            namespace: null,
          },
        ],
        skillRoots: [path.join(copy, '.claude/skills/zip')],
        mcpServers: [],
      },
    ])
    expect((await treeNow(tree.id))?.ownSkills).toEqual([
      ownSkillSwitch('review', true),
      ownSkillSwitch('zip', true, '.claude/skills/zip'),
    ])
  })

  it('start off when a Skill on in the Tree has the name, and stay off once that one goes off', async () => {
    const library = newFolder('library')
    writeSkill(path.join(library, 'review'), 'Review')
    const entry = await addSkillFolder(library)
    const tree = await createTree()
    writeSkill(path.join(newFolder('copy'), '.agents/skills/review'), 'review')

    await sendPrompt(tree.id, null)

    expect(sentSkills()[0]?.skills.map(skill => skill.folder)).toEqual([
      path.join(library, 'review'),
    ])
    expect((await treeNow(tree.id))?.ownSkills).toEqual([
      ownSkillSwitch('review', false),
    ])

    await value({
      type: 'tree.set-skill',
      treeId: tree.id,
      folderId: entry.id,
      name: 'Review',
      on: false,
    })
    await ownListed(tree.id)

    expect((await treeNow(tree.id))?.ownSkills).toEqual([
      ownSkillSwitch('review', false),
    ])
  })

  it('of two new ones with one name, switch on the .agents/skills one', async () => {
    const copy = newFolder('copy')
    writeSkill(path.join(copy, '.claude/skills/review'), 'review')
    writeSkill(path.join(copy, '.agents/skills/review'), 'review')
    const tree = await createTree()

    await ownListed(tree.id)

    expect((await treeNow(tree.id))?.ownSkills).toEqual([
      ownSkillSwitch('review', true),
      ownSkillSwitch('review', false, '.claude/skills/review'),
    ])
  })

  it('switch off a library Skill with the name when switched on, saying which, and the reverse', async () => {
    const library = newFolder('library')
    writeSkill(path.join(library, 'review'), 'review')
    const entry = await addSkillFolder(library)
    const tree = await createTree()
    writeSkill(path.join(newFolder('copy'), '.agents/skills/review'), 'review')
    await ownListed(tree.id)

    const own = await skillSwitched({
      type: 'tree.set-own-skill',
      treeId: tree.id,
      path: '.agents/skills/review',
      on: true,
    })

    expect(own.tree.folderSkills).toEqual([])
    expect(own.tree.ownSkills).toEqual([ownSkillSwitch('review', true)])
    expect(own.clashes).toEqual([
      {
        name: 'review',
        on: {type: 'tree', path: '.agents/skills/review'},
        off: {type: 'folder', folder: library},
      },
    ])

    const fromLibrary = await skillSwitched({
      type: 'tree.set-skill',
      treeId: tree.id,
      folderId: entry.id,
      name: 'review',
      on: true,
    })

    expect(fromLibrary.tree.ownSkills).toEqual([
      ownSkillSwitch('review', false),
    ])
    expect(fromLibrary.clashes).toEqual([
      {
        name: 'review',
        on: {type: 'folder', folder: library},
        off: {type: 'tree', path: '.agents/skills/review'},
      },
    ])
  })

  it('clash across the Tree with an on Skill no Working copy now holds', async () => {
    const tree = await createTree()
    writeSkill(path.join(newFolder('copy'), '.agents/skills/review'), 'review')
    await ownListed(tree.id)

    ownFolder = newFolder('other')
    writeSkill(path.join(ownFolder, '.claude/skills/review'), 'review')

    expect(await ownListed(tree.id)).toEqual([
      {
        path: '.claude/skills/review',
        name: 'review',
        description: 'review.',
        folder: path.join(ownFolder, '.claude/skills/review'),
        namespace: null,
      },
    ])
    expect((await treeNow(tree.id))?.ownSkills).toEqual([
      ownSkillSwitch('review', true),
      ownSkillSwitch('review', false, '.claude/skills/review'),
    ])
  })

  it('switch off one renamed to the name of another on, keeping the other and saying so', async () => {
    const copy = newFolder('copy')
    writeSkill(path.join(copy, '.agents/skills/review'), 'review')
    writeSkill(path.join(copy, '.agents/skills/check'), 'check')
    const tree = await createTree()
    await ownListed(tree.id)
    published = []

    writeSkill(path.join(copy, '.agents/skills/check'), 'review')
    await ownListed(tree.id)

    expect((await treeNow(tree.id))?.ownSkills).toEqual([
      ownSkillSwitch('review', false, '.agents/skills/check'),
      ownSkillSwitch('review', true),
    ])
    expect(clashesTold()).toEqual([
      {
        name: 'review',
        on: {type: 'tree', path: '.agents/skills/review'},
        off: {type: 'tree', path: '.agents/skills/check'},
      },
    ])
  })

  it('keep a switch per folder, so one set in one Thread holds in another with that folder', async () => {
    const tree = await createTree()
    writeSkill(path.join(newFolder('copy'), '.agents/skills/review'), 'review')
    await ownListed(tree.id)
    await value({
      type: 'tree.set-own-skill',
      treeId: tree.id,
      path: '.agents/skills/review',
      on: false,
    })

    ownFolder = newFolder('other')
    writeSkill(path.join(ownFolder, '.agents/skills/review'), 'review')
    await sendPrompt(tree.id, null)

    expect(sentSkills()[0]?.skills).toEqual([])
  })

  it('are none, and record nothing, for a Thread with no folder', async () => {
    const tree = await createTree()
    writeSkill(path.join(newFolder('copy'), '.agents/skills/review'), 'review')
    ownFolder = null

    expect(await ownListed(tree.id)).toEqual([])
    expect((await treeNow(tree.id))?.ownSkills).toEqual([])
  })

  it('refuse a switch for a Skill no scan found', async () => {
    const tree = await createTree()

    expect(
      await send({
        type: 'tree.set-own-skill',
        treeId: tree.id,
        path: '.agents/skills/review',
        on: true,
      })
    ).toMatchObject({
      ok: false,
      error: {message: 'That Skill isn’t in this Tree’s files.'},
    })
  })
})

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
      onInNewTrees: true,
      skills: [
        {
          name: 'review',
          description: 'review.',
          folder: path.join(folder, 'skills', 'review'),
          namespace: 'Review Kit',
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
            namespace: 'Review Kit',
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

    expect(plain).toMatchObject({name: 'bare', skills: [{namespace: null}]})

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
          namespace: 'Review Kit',
        },
        {
          name: 'Review',
          folder: path.join(bare, 'skills', 'Review'),
          namespace: null,
        },
      ],
    ])
  })

  it('names each Skill after the manifest above its real folder, so a library folder inside a Plugin clashes with that Plugin’s Skill, a Plugin’s Skill linked from outside it clashes with a library Skill, and a library Skill named like a Plugin’s on Codex clashes with it, and a Reply loads each by that name', async () => {
    const kit = newFolder('review-kit')
    writePlugin(kit, {})
    const inside = writeSkill(path.join(kit, 'extra', 'review'), 'review')
    const lintKit = newFolder('lint-kit')
    writeFile(
      path.join(lintKit, '.claude-plugin', 'plugin.json'),
      JSON.stringify({name: 'Lint Kit'})
    )
    const shared = writeSkill(path.join(newFolder('shared'), 'lint'), 'lint')
    fs.mkdirSync(path.join(lintKit, 'skills'))
    fs.symlinkSync(shared, path.join(lintKit, 'skills', 'lint'), 'dir')
    const loose = newFolder('loose')
    writeSkill(path.join(loose, 'lint'), 'lint')

    const reviewPlugin = await addPlugin(kit)
    clock = new Date('2026-10-19T13:00:00.000Z')
    const insideEntry = await addSkillFolder(path.dirname(inside))
    const lintPlugin = await addPlugin(lintKit)
    clock = new Date('2026-10-19T14:00:00.000Z')
    await addSkillFolder(loose)
    const tree = await createTree()

    expect(tree.folderSkills).toEqual([])
    expect(tree.pluginSkills).toEqual([
      {pluginId: reviewPlugin.id, name: 'review'},
      {pluginId: lintPlugin.id, name: 'lint'},
    ])

    await sendPrompt(tree.id, null)

    expect(sentSkills().map(sent => sent.skills)).toEqual([
      [
        {
          name: 'review',
          folder: path.join(kit, 'skills', 'review'),
          namespace: 'Review Kit',
        },
        {
          name: 'lint',
          folder: path.join(lintKit, 'skills', 'lint'),
          namespace: null,
        },
      ],
    ])

    const on = await skillSwitched({
      type: 'tree.set-skill',
      treeId: tree.id,
      folderId: insideEntry.id,
      name: 'review',
      on: true,
    })

    expect(on.clashes).toEqual([
      {
        name: 'Review Kit:review',
        on: {type: 'folder', folder: path.dirname(inside)},
        off: {type: 'plugin', name: 'Review Kit', folder: kit},
      },
    ])

    const later = await createTree()
    await value({
      type: 'tree.set-skill',
      treeId: later.id,
      folderId: insideEntry.id,
      name: 'review',
      on: true,
    })
    await sendPrompt(later.id, null)

    expect(sentSkills().at(-1)?.skills).toContainEqual({
      name: 'review',
      folder: inside,
      namespace: 'Review Kit',
    })

    const back = await skillSwitched({
      type: 'tree.set-plugin-skill',
      treeId: tree.id,
      pluginId: reviewPlugin.id,
      name: 'review',
      on: true,
    })

    expect(back.tree.folderSkills).toEqual([])

    const odd = newFolder('odd')
    writeSkill(path.join(odd, 'spaced'), 'Review Kit:review')
    const oddEntry = await addSkillFolder(odd)

    const spaced = await skillSwitched({
      type: 'tree.set-skill',
      treeId: tree.id,
      folderId: oddEntry.id,
      name: 'Review Kit:review',
      on: true,
    })

    expect(spaced.clashes).toEqual([
      {
        name: 'Review Kit:review',
        on: {type: 'folder', folder: odd},
        off: {type: 'plugin', name: 'Review Kit', folder: kit},
      },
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
      {name: 'Lint Kit', skills: [{namespace: 'Lint Kit'}]},
    ])
    expect(bare.plugins).toMatchObject([
      {name: 'review-kit', skills: [{namespace: null}]},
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
          namespace: null,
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

describe('Themes', () => {
  const ocean = {
    version: 1,
    name: 'Ocean',
    dark: {background: '#101820', foreground: '#e0e6ee', primary: '#4fa3ff'},
  } as const

  async function importOcean() {
    const outcome = await send({type: 'theme.import', theme: ocean})

    if (!outcome.ok) throw new Error(outcome.error.message)

    return ThemeImportResult.parse(outcome.value).entry.id
  }

  it('imports a Theme and tells every window the list', async () => {
    const outcome = await send({type: 'theme.import', theme: ocean})

    expect(outcome).toEqual({
      ok: true,
      value: {
        entry: {id: expect.any(String), builtIn: false, theme: ocean},
        replaced: false,
      },
    })
    expect(published).toEqual([
      {
        type: 'THEMES_CHANGED',
        themes: [
          expect.objectContaining({id: 'hearth'}),
          expect.objectContaining({theme: ocean}),
        ],
      },
    ])
  })

  it.each([
    ['the Theme', {...ocean, extra: true}],
    ['a set', {...ocean, dark: {...ocean.dark, extra: '#000000'}}],
  ])('refuses an import carrying an unknown key in %s', async (_, theme) => {
    const outcome = await send({type: 'theme.import', theme})

    expect(outcome).toMatchObject({ok: false, error: {code: 'invalid-command'}})
    expect(published).toEqual([])
  })

  it('deletes a Theme, and puts Hearth back when it was the chosen one', async () => {
    const id = await importOcean()
    await send({type: 'settings.update', changes: {themeId: id}})
    published.length = 0

    expect(await send({type: 'theme.delete', id})).toEqual({
      ok: true,
      value: {},
    })
    expect(published).toEqual([
      {
        type: 'THEMES_CHANGED',
        themes: [expect.objectContaining({id: 'hearth'})],
      },
      {
        type: 'SETTINGS_CHANGED',
        settings: expect.objectContaining({themeId: 'hearth'}),
      },
    ])
  })

  it('keeps the chosen Theme when another one is deleted', async () => {
    const id = await importOcean()
    published.length = 0

    expect(await send({type: 'theme.delete', id})).toEqual({
      ok: true,
      value: {},
    })
    expect(published).toEqual([
      {
        type: 'THEMES_CHANGED',
        themes: [expect.objectContaining({id: 'hearth'})],
      },
    ])
  })

  it('says a Theme no longer in the list can’t be exported', async () => {
    expect(await send({type: 'theme.export', id: crypto.randomUUID()})).toEqual(
      {
        ok: false,
        error: {
          code: 'not-found',
          message: 'That theme is no longer in the list.',
        },
      }
    )
  })
})

function entriesIn(text: string | undefined) {
  return DiagnosticsExportSchema.parse(JSON.parse(text ?? '')).entries
}

describe('Diagnostics', () => {
  const caught: Extract<Command, {type: 'diagnostics.record'}> = {
    type: 'diagnostics.record',
    treeId: null,
    chatOpen: false,
    errorClass: 'TypeError',
    causes: ['RangeError'],
    frames: [
      {
        module: 'renderer/dist/index.js',
        function: 'render',
        line: 4,
        column: 2,
      },
    ],
  }

  it('copies an error the window caught, as a renderer entry that never prompts', async () => {
    await send(caught)

    expect(await send({type: 'diagnostics.copy'})).toEqual({
      ok: true,
      value: {},
    })
    expect(entriesIn(copied[0])).toEqual([
      expect.objectContaining({
        process: 'renderer',
        fatal: false,
        errorClass: 'TypeError',
        causes: ['RangeError'],
        frames: caught.frames,
      }),
    ])
  })

  it('exports to the file the user picks, and saves nothing when they cancel', async () => {
    await send(caught)
    saveAs = path.join(attachmentsDir, 'exported.json')

    expect(await send({type: 'diagnostics.export'})).toEqual({
      ok: true,
      value: {saved: true},
    })
    expect(entriesIn(fs.readFileSync(saveAs, 'utf8'))).toHaveLength(1)
    expect(offeredNames).toEqual(['Unimatrix Zero diagnostics.json'])

    saveAs = null

    expect(await send({type: 'diagnostics.export'})).toEqual({
      ok: true,
      value: {saved: false},
    })
  })

  it('clears every entry', async () => {
    await send(caught)

    await send({type: 'diagnostics.clear'})
    await send({type: 'diagnostics.copy'})

    expect(entriesIn(copied[0])).toEqual([])
  })

  async function lastCommandStamped() {
    await send(caught)
    await send({type: 'diagnostics.copy'})

    return entriesIn(copied.at(-1)).at(-1)?.lastCommand
  }

  it('stamps an entry with the window’s last command up to 60 s before it', async () => {
    await send({type: 'tree.list'})
    clock = new Date(clock.getTime() + 60_000)

    expect(await lastCommandStamped()).toBe('tree.list')
  })

  it('stamps no last command on an entry more than 60 s after it', async () => {
    await send({type: 'tree.list'})
    clock = new Date(clock.getTime() + 60_001)

    expect(await lastCommandStamped()).toBeNull()
  })

  it('never takes a ping, the window’s own error or the Report dialog’s commands as what the user was doing', async () => {
    await send({type: 'tree.list'})
    await send({type: 'app.ping', nonce: 'n'})
    await send({type: 'reports.problems'})
    await send(caught)

    expect(await lastCommandStamped()).toBe('tree.list')
  })

  it('records once, by our code and its classes, an Archive that can’t read the app’s own files, and still tells the window why', async () => {
    const unreadable = new OwnFilesUnreadable(
      new Error('EACCES: permission denied, open /Users/zebulon/notes.png')
    )

    deps.archives = {
      contents: async () => {
        throw unreadable
      },
      save: async () => {
        throw new Error('Not enough space there.')
      },
    }

    const outcome = await send({
      type: 'archive.contents',
      target: {kind: 'everything'},
    })

    await send({type: 'archive.save', target: {kind: 'everything'}})
    await send({type: 'diagnostics.copy'})

    expect(outcome).toEqual({
      ok: false,
      error: {code: 'handler-failed', message: unreadable.message},
    })
    expect(entriesIn(copied[0])).toEqual([
      expect.objectContaining({
        process: 'main',
        fatal: false,
        errorClass: 'OwnFilesUnreadable',
        code: 'own-files-unreadable',
        causes: ['Error'],
      }),
    ])
  })

  it('dismisses the crash Band and tells the window, keeping the crash in Diagnostics', async () => {
    diagnostics.rendererCrashed('crashed', 139)

    await send({type: 'diagnostics.dismiss-crash'})
    await send({type: 'diagnostics.copy'})

    expect(diagnostics.crash()).toBeNull()
    expect(published).toEqual([{type: 'CRASH_CHANGED', crash: null}])
    expect(entriesIn(copied[0])).toEqual([
      expect.objectContaining({
        process: 'renderer',
        fatal: true,
        exit: {reason: 'crashed', code: 139},
      }),
    ])
  })
})

async function problemsListed() {
  const outcome = await send({type: 'reports.problems'})

  return outcome.ok && 'problems' in outcome.value ? outcome.value.problems : []
}

async function previewed(
  fields: Partial<ReportRequest> & Pick<ReportRequest, 'treeId' | 'chatOpen'>
) {
  const outcome = await send({
    type: 'reports.preview',
    problem: 'none',
    description: 'It froze.',
    ...fields,
  })

  if (!outcome.ok) throw new Error(outcome.error.message)

  const {text} = z.object({text: z.string()}).parse(outcome.value)
  const json = /```json\n(?<json>[\s\S]*)\n```\n$/.exec(text)?.groups?.json

  return ReportSchema.parse(JSON.parse(json ?? 'null'))
}

describe('Reports', () => {
  const caught: Extract<Command, {type: 'diagnostics.record'}> = {
    type: 'diagnostics.record',
    treeId: null,
    chatOpen: false,
    errorClass: 'TypeError',
    causes: [],
    frames: [
      {module: 'renderer/src/app.tsx', function: 'render', line: 4, column: 2},
    ],
  }

  it('remembers a sent Report through Clear diagnostics, so the same problem says where it went', async () => {
    await send(caught)

    const [problem] = await problemsListed()
    const fingerprint = problem?.fingerprint ?? ''

    const sent = await send({
      type: 'reports.send',
      problem: fingerprint,
      description: '',
      treeId: null,
      chatOpen: false,
    })

    await send({type: 'diagnostics.clear'})
    await send(caught)

    expect(sent).toEqual({
      ok: true,
      value: {
        status: 'sent',
        issue: 41,
        link: 'https://github.com/qodesmith/unimatrix-zero/issues/41',
      },
    })
    expect(
      await send({
        type: 'reports.send',
        problem: fingerprint,
        description: '',
        treeId: null,
        chatOpen: false,
      })
    ).toEqual({ok: true, value: {status: 'reported-before', issue: 41}})
    expect(relayed).toEqual(['https://relay.example.workers.dev/reports'])
  })

  it('tells the window a crash is reported once its Report is sent', async () => {
    diagnostics.rendererCrashed('crashed', 139)

    await send({
      type: 'reports.send',
      problem: diagnostics.crash()?.fingerprint ?? '',
      description: '',
      treeId: null,
      chatOpen: false,
    })

    expect(published).toEqual([
      {
        type: 'CRASH_CHANGED',
        crash: {process: 'renderer', reported: 41, fixedIn: null},
      },
    ])
  })

  it('carries the open Tree’s shape: its Turns counted, its own Permission mode, its MCP servers on and chat mode as the window says', async () => {
    const tree = await createTree()
    const root = await sendPrompt(tree.id, null)
    answer(tree.id, root.reply.id)
    const branch = await sendPrompt(tree.id, root.reply.id)
    answer(tree.id, branch.reply.id)
    await sendPrompt(tree.id, root.reply.id)
    await sendPrompt(tree.id, branch.reply.id)
    await send({
      type: 'tree.set-permission-mode',
      treeId: tree.id,
      mode: 'supervised',
    })
    const [server] = (await addServers()).entries
    await setMcpServer(tree.id, server?.id ?? '', true)

    expect((await previewed({treeId: tree.id, chatOpen: true})).tree).toEqual({
      depth: 6,
      turns: 8,
      forks: 1,
      chatOpen: true,
      linkedFolder: false,
      permissionMode: 'supervised',
      skillsOn: 0,
      mcpServersOn: 1,
      pluginsOn: 0,
    })
  })

  it('counts the Skills on in the Tree, its own that are off left out, and the Plugins on', async () => {
    const library = newFolder('library')
    const kit = newFolder('kit')
    writeSkill(path.join(library, 'pdf'), 'pdf')
    writeSkill(path.join(kit, 'skills', 'csv'), 'csv')
    writeSkill(path.join(kit, 'skills', 'zip'), 'zip')
    await addSkillFolder(library)
    await addPlugin(kit)
    ownFolder = newFolder('copy')
    writeSkill(path.join(ownFolder, '.agents/skills/review'), 'review')
    writeSkill(path.join(ownFolder, '.claude/skills/review'), 'review')
    const tree = await createTree()
    await ownListed(tree.id)

    expect(
      (await previewed({treeId: tree.id, chatOpen: false})).tree
    ).toMatchObject({
      skillsOn: 4,
      pluginsOn: 1,
    })
  })

  it('names a user’s own Theme only as custom, takes the global Permission mode for a Tree with none of its own, and reads the canvas orientation and Theme mode from Settings', async () => {
    const tree = await createTree()

    const ocean = await send({
      type: 'theme.import',
      theme: {
        version: 1,
        name: 'Ocean',
        dark: {
          background: '#101820',
          foreground: '#e0e6ee',
          primary: '#4fa3ff',
        },
      },
    })

    if (!ocean.ok) throw new Error(ocean.error.message)

    await send({
      type: 'settings.update',
      changes: {
        themeId: ThemeImportResult.parse(ocean.value).entry.id,
        permissionMode: 'auto',
        canvasOrientation: 'horizontal',
        themeMode: 'dark',
      },
    })

    expect(await previewed({treeId: tree.id, chatOpen: false})).toMatchObject({
      settings: {
        theme: 'custom',
        canvasOrientation: 'horizontal',
        themeMode: 'dark',
      },
      tree: {permissionMode: 'auto'},
    })
  })

  it('says no Tree was open with none open, or for a Tree that’s gone, and still reads the Settings', async () => {
    expect(await previewed({treeId: null, chatOpen: false})).toMatchObject({
      settings: {theme: 'hearth'},
      tree: 'none-open',
    })
    expect(
      await previewed({treeId: crypto.randomUUID(), chatOpen: true})
    ).toMatchObject({settings: {theme: 'hearth'}, tree: 'none-open'})
  })

  it('describes a window error as it was when it happened, after the user opens another Tree and changes the Theme mode', async () => {
    const openThen = await createTree()
    await sendPrompt(openThen.id, null)
    await send({...caught, treeId: openThen.id, chatOpen: true})
    const [problem] = await problemsListed()

    const openNow = await createTree()
    await send({type: 'settings.update', changes: {themeMode: 'dark'}})

    expect(
      await previewed({
        problem: problem?.fingerprint ?? '',
        treeId: openNow.id,
        chatOpen: false,
      })
    ).toMatchObject({
      settings: {themeMode: 'system'},
      tree: {turns: 2, chatOpen: true},
    })
  })

  it('says a problem cleared from Diagnostics is gone', async () => {
    await send(caught)

    const [problem] = await problemsListed()

    await send({type: 'diagnostics.clear'})

    expect(
      await send({
        type: 'reports.preview',
        problem: problem?.fingerprint ?? '',
        description: '',
        treeId: null,
        chatOpen: false,
      })
    ).toEqual({
      ok: false,
      error: {
        code: 'not-found',
        message:
          'That problem is no longer in Diagnostics. Close this and open Report a problem… again.',
      },
    })
  })
})
