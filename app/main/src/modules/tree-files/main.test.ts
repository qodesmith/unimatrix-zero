import type {Database} from '#modules/database/main'
import type {Desktop} from './main'
import type {FolderEvents, FolderWatcher} from './watching'
import type {AppEvent} from '@uz/contract/events'
import type {HostCommand} from '@uz/contract/host'
import type {ProviderId} from '@uz/contract/providers'
import type {ReplyEvent} from '@uz/contract/turns'

import {openDatabase, schema} from '#modules/database/main'
import {createTrees} from '#modules/trees/main'
import {createTurns} from '#modules/turns/main'
import {DEFAULT_TREE_TOOLS} from '@uz/contract/tools'
import {eq} from 'drizzle-orm'
import {execFileSync} from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, describe, expect, inject, it, vi} from 'vitest'

import {createTreeFiles} from './main'
import {removeFolder} from './test-cleanup'

const migrationsFolder = path.resolve(import.meta.dirname, '../../../drizzle')

let db: Database
let userData: string
let published: AppEvent[]
let failures: unknown[]
let gitProgram: string | null
let waitedForGit: number
let hostCommands: HostCommand[]
let snapshots: Promise<void>[]
let treeFiles: ReturnType<typeof createTreeFiles>
let turns: ReturnType<typeof createTurns>
let treeId: string
let watchers: FakeWatcher[]

interface FakeWatcher {
  folder: string
  ignored: (name: string) => boolean
  changed: (name: string | null) => void
  fail: (error: Error) => void
  closed: boolean
}

function watchFolder(
  folder: string,
  {ignored, changed}: FolderEvents
): FolderWatcher {
  const watcher: FakeWatcher = {
    folder,
    ignored,
    changed,
    fail: () => undefined,
    closed: false,
  }

  watchers.push(watcher)

  return {
    close: () => {
      watcher.closed = true
    },
    on: (_event, failed) => {
      watcher.fail = failed
    },
  }
}

function watched() {
  return watchers.filter(watcher => !watcher.closed)
}

function watchedFolders() {
  return watched().map(({folder}) => folder)
}

function unused(): never {
  throw new Error('These tests open no file')
}

const noDesktop: Desktop = {
  platform: process.platform,
  editor: () => null,
  openWithDefaultApp: unused,
  openInBrowser: unused,
  openInEditor: unused,
  quickLook: unused,
  reveal: unused,
  pickSaveFile: unused,
  pickFolder: unused,
  thumbnail: unused,
}

function launch() {
  treeFiles = createTreeFiles({
    db,
    userData,
    tempDir: path.join(userData, '..', 'uz-no-copies'),
    desktop: noDesktop,
    publish: event => published.push(event),
    onFailure: error => failures.push(error),
    gitProgram: () => gitProgram,
    onWaitingForGit: () => {
      waitedForGit += 1
    },
    watchFolder,
  })

  turns = createTurns({
    db,
    publish: event => published.push(event),
    hosts: {
      ready: () => true,
      send: (_provider, command) => hostCommands.push(command),
    },
    vendorProgramFor: () => ({program: null, configDir: '/config'}),
    workingCopyFor: treeFiles.claimWorkingCopy,
    onRepliesDeleted: treeFiles.repliesDeleted,
    compactionSettingsFor: () => ({auto: true, threshold: null}),
    permissionMode: () => 'full-access',
    platform: 'darwin',
    sandboxFolders: {
      hiddenFolders: [],
      treesFolder: '/trees',
      workingCopiesFolder: '/working-copies',
    },
    listedModels: () => [],
    attachmentDirs: {
      store: path.join(userData, 'attachments'),
      links: path.join(userData, 'tree-attachments'),
    },
    now: () => new Date(),
    onTurnsChanged: () => undefined,
    onReplyFinished: finished =>
      snapshots.push(treeFiles.replyFinished(finished)),
    toolLibrariesFor: () => ({skills: [], skillRoots: [], mcpServers: []}),
  })

  snapshots.push(treeFiles.takeMissedSnapshots())
}

beforeEach(() => {
  db = openDatabase({file: ':memory:', migrationsFolder})
  userData = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-user-data-'))
  published = []
  failures = []
  gitProgram = inject('gitProgram')
  waitedForGit = 0
  hostCommands = []
  snapshots = []
  watchers = []

  launch()

  treeId = createTrees(db).create(new Date(), '', DEFAULT_TREE_TOOLS).id
})

afterEach(async () => {
  vi.useRealTimers()
  await treeFiles.withChangedFiles(treeId, [])
  treeFiles.stopWatching()
  removeFolder(userData)
})

function send(parentReplyId: string | null, provider: ProviderId = 'claude') {
  const sent = turns.sendPrompt({
    model: {provider, model: 'fake'},
    treeId,
    parentReplyId,
    text: 'Hi',
  })

  if (!sent) throw new Error('The Reply it answers is gone')

  return sent.reply.id
}

function startOf(replyId: string) {
  const started = hostCommands.find(
    command =>
      command.type === 'reply.start' && command.request.replyId === replyId
  )

  return started?.type === 'reply.start' ? started : null
}

function folderOf(replyId: string) {
  const started = startOf(replyId)

  if (!started) throw new Error('It never started')

  return started.request.workingCopy
}

async function whenStarted(replyId: string) {
  await expect.poll(() => startOf(replyId)).not.toBeNull()
}

function aiWrites(replyId: string, name: string, text: string) {
  const file = path.join(folderOf(replyId), name)
  fs.mkdirSync(path.dirname(file), {recursive: true})
  fs.writeFileSync(file, text)
}

type Without<T> = T extends unknown ? Omit<T, 'treeId' | 'replyId'> : never

function fromHost(
  replyId: string,
  event: Without<ReplyEvent>,
  provider: ProviderId = 'claude'
) {
  turns.hostEvent(provider, {...event, treeId, replyId})
}

async function finish(
  replyId: string,
  status: 'complete' | 'stopped' | 'failed' = 'complete',
  provider: ProviderId = 'claude'
) {
  fromHost(replyId, {type: 'RUN_FINISHED', status}, provider)
  await Promise.all(snapshots)
}

function filesChanged() {
  return published.filter(event => event.type === 'FILES_CHANGED')
}

function savedSnapshot(replyId: string) {
  return db
    .select({
      snapshotCommit: schema.replies.snapshotCommit,
      noSnapshot: schema.replies.noSnapshot,
    })
    .from(schema.replies)
    .where(eq(schema.replies.id, replyId))
    .get()
}

function snapshotOf(replyId: string) {
  return savedSnapshot(replyId)?.snapshotCommit
}

async function listed() {
  const {replies} = turns.list(treeId)
  const withFiles = await treeFiles.withChangedFiles(treeId, replies)

  return Object.fromEntries(withFiles.map(reply => [reply.id, reply.files]))
}

function inUserData() {
  return fs.readdirSync(userData).toSorted()
}

it('leaves a Tree whose AI never writes with an empty folder and nothing else', async () => {
  const replyId = send(null)
  const folder = folderOf(replyId)

  await finish(replyId)

  expect(fs.readdirSync(folder)).toEqual([])
  expect(inUserData()).toEqual(['trees'])
  expect(snapshotOf(replyId)).toBeNull()
  expect(filesChanged()).toEqual([])
  expect(await listed()).toEqual({[replyId]: []})
  expect(failures).toEqual([])
})

it('makes the hidden store with the AI’s first write, outside the Tree’s folder, and says after the Reply ends which files it created', async () => {
  const quiet = send(null)
  await finish(quiet)

  const replyId = await sentFrom(quiet)
  aiWrites(replyId, 'notes/plan.md', 'A plan')
  published = []
  await finish(replyId)

  expect(inUserData()).toEqual(['tree-stores', 'trees'])
  expect(fs.readdirSync(path.join(userData, 'tree-stores'))).toEqual([
    `${treeId}.git`,
  ])
  expect(fs.readdirSync(folderOf(replyId))).toEqual(['notes'])
  expect(snapshotOf(replyId)).toMatch(/^[0-9a-f]{40}$/)
  expect(published).toEqual([
    {type: 'RUN_FINISHED', treeId, replyId, status: 'complete'},
    {
      type: 'FILES_CHANGED',
      treeId,
      replyId,
      files: [{path: 'notes/plan.md', change: 'created', size: 6}],
    },
  ])
  expect(await listed()).toEqual({
    [quiet]: [],
    [replyId]: [{path: 'notes/plan.md', change: 'created', size: 6}],
  })
  expect(failures).toEqual([])
})

it('lists the files a Reply changed while its Snapshot is still being taken, the Tree’s first included', async () => {
  const first = send(null)
  aiWrites(first, 'a.txt', 'one')
  fromHost(first, {type: 'RUN_FINISHED', status: 'complete'})

  expect(await listed()).toEqual({
    [first]: [{path: 'a.txt', change: 'created', size: 3}],
  })

  const second = send(first)
  await whenStarted(second)
  aiWrites(second, 'b.txt', 'two')
  fromHost(second, {type: 'RUN_FINISHED', status: 'complete'})

  expect(await listed()).toEqual({
    [first]: [{path: 'a.txt', change: 'created', size: 3}],
    [second]: [{path: 'b.txt', change: 'created', size: 3}],
  })
})

it('gives a Reply that changed nothing its parent’s Snapshot and no files, and the next Reply only what it changed itself', async () => {
  const first = send(null)
  aiWrites(first, 'a.txt', 'one')
  aiWrites(first, 'b.txt', 'two')
  await finish(first)

  const second = await sentFrom(first)
  await finish(second)

  const third = await sentFrom(second)
  aiWrites(third, 'a.txt', 'one more')
  fs.rmSync(path.join(folderOf(third), 'b.txt'))
  published = []
  await finish(third, 'stopped')

  expect(snapshotOf(second)).toBe(snapshotOf(first))
  expect(snapshotOf(third)).not.toBe(snapshotOf(first))
  expect(filesChanged()).toEqual([
    {
      type: 'FILES_CHANGED',
      treeId,
      replyId: third,
      files: [
        {path: 'a.txt', change: 'edited', size: 8},
        {path: 'b.txt', change: 'deleted', size: null},
      ],
    },
  ])
  expect(await listed()).toEqual({
    [first]: [
      {path: 'a.txt', change: 'created', size: 3},
      {path: 'b.txt', change: 'created', size: 3},
    ],
    [second]: [],
    [third]: [
      {path: 'a.txt', change: 'edited', size: 8},
      {path: 'b.txt', change: 'deleted', size: null},
    ],
  })
})

it('takes a failed Reply’s Snapshot too, and its Retry’s in its place', async () => {
  const replyId = send(null)
  aiWrites(replyId, 'draft.md', 'half')
  await finish(replyId, 'failed')
  const failed = snapshotOf(replyId)

  turns.retry(treeId, replyId)
  const cleared = snapshotOf(replyId)
  aiWrites(replyId, 'draft.md', 'whole thing')
  await finish(replyId)

  expect(failed).toMatch(/^[0-9a-f]{40}$/)
  expect(cleared).toBeNull()
  expect(snapshotOf(replyId)).not.toBe(failed)
  expect(await listed()).toEqual({
    [replyId]: [{path: 'draft.md', change: 'created', size: 11}],
  })
})

it('starts the next Reply only once the Snapshot being taken is done, and takes that Snapshot once', async () => {
  const first = send(null)
  aiWrites(first, 'a.txt', 'one')
  fromHost(first, {type: 'RUN_FINISHED', status: 'complete'})
  hostCommands = []

  const second = send(first)

  expect(hostCommands).toEqual([])
  expect(snapshotOf(first)).toBeNull()

  await Promise.all(snapshots)
  await expect
    .poll(() => hostCommands)
    .toMatchObject([{type: 'reply.start', request: {replyId: second}}])
  expect(snapshotOf(first)).toMatch(/^[0-9a-f]{40}$/)
  expect(filesChanged()).toEqual([
    {
      type: 'FILES_CHANGED',
      treeId,
      replyId: first,
      files: [{path: 'a.txt', change: 'created', size: 3}],
    },
  ])
})

it('never starts a Reply that was stopped with every other in its Tree while the Snapshot was taken', async () => {
  const first = send(null)
  aiWrites(first, 'a.txt', 'one')
  fromHost(first, {type: 'RUN_FINISHED', status: 'complete'})

  send(first)
  turns.stopAll(treeId)
  hostCommands = []
  await Promise.all(snapshots)
  await new Promise(resolve => {
    setImmediate(resolve)
  })

  expect(hostCommands).toEqual([])
})

it.each(['claude', 'chatgpt'] as const)(
  'takes the Snapshot of a Reply written on %s from the folder its vendor program ran in',
  async provider => {
    const replyId = send(null, provider)

    aiWrites(replyId, 'notes.txt', 'HERON')
    await finish(replyId, 'complete', provider)

    expect(filesChanged()).toEqual([
      {
        type: 'FILES_CHANGED',
        treeId,
        replyId,
        files: [{path: 'notes.txt', change: 'created', size: 5}],
      },
    ])
    expect(failures).toEqual([])
  }
)

it('reports a Snapshot it can’t take, leaves the Reply as it finished, and takes it before the next Reply starts', async () => {
  const replyId = send(null)
  const store = path.join(userData, 'tree-stores', `${treeId}.git`)
  aiWrites(replyId, 'a.txt', 'one')
  fs.mkdirSync(path.dirname(store))
  fs.writeFileSync(store, '')

  await finish(replyId)

  expect(failures).toHaveLength(1)
  expect(snapshotOf(replyId)).toBeNull()
  expect(turns.list(treeId).replies).toMatchObject([{status: 'complete'}])

  fs.rmSync(store)
  const next = send(replyId)
  await whenStarted(next)
  aiWrites(next, 'b.txt', 'two')
  await finish(next)

  expect(await listed()).toEqual({
    [replyId]: [{path: 'a.txt', change: 'created', size: 3}],
    [next]: [{path: 'b.txt', change: 'created', size: 3}],
  })
})

it('takes no Snapshot while the app’s git isn’t in place, leaves the Reply as it finished, reports no failure, and takes it before the next Reply once git is in place', async () => {
  const program = gitProgram
  gitProgram = null
  const replyId = send(null)
  aiWrites(replyId, 'a.txt', 'one')

  await finish(replyId)

  expect(savedSnapshot(replyId)).toEqual({
    snapshotCommit: null,
    noSnapshot: 'failed',
  })
  expect(turns.list(treeId).replies).toMatchObject([{status: 'complete'}])
  expect(waitedForGit).toBe(1)
  expect(failures).toEqual([])

  gitProgram = program
  const next = send(replyId)
  await whenStarted(next)
  aiWrites(next, 'b.txt', 'two')
  await finish(next)

  expect(await listed()).toEqual({
    [replyId]: [{path: 'a.txt', change: 'created', size: 3}],
    [next]: [{path: 'b.txt', change: 'created', size: 3}],
  })
})

it('fails the Snapshot, not the Reply, when the app’s git is gone from its path', async () => {
  gitProgram = path.join(userData, 'vendor', 'git', 'gone', 'git')
  const replyId = send(null)
  aiWrites(replyId, 'a.txt', 'one')

  await finish(replyId)

  expect(failures).toMatchObject([{code: 'ENOENT'}])
  expect(savedSnapshot(replyId)?.noSnapshot).toBe('failed')
  expect(turns.list(treeId).replies).toMatchObject([{status: 'complete'}])
})

it('takes the Snapshot of a Reply the app quit on before the next Reply starts, and says which files it changed', async () => {
  const quit = send(null)
  aiWrites(quit, 'a.txt', 'one')

  launch()
  const next = send(quit)
  await whenStarted(next)
  aiWrites(next, 'b.txt', 'two')
  await finish(next)

  expect(filesChanged()).toEqual([
    {
      type: 'FILES_CHANGED',
      treeId,
      replyId: quit,
      files: [{path: 'a.txt', change: 'created', size: 3}],
    },
    {
      type: 'FILES_CHANGED',
      treeId,
      replyId: next,
      files: [{path: 'b.txt', change: 'created', size: 3}],
    },
  ])
  expect(await listed()).toEqual({
    [quit]: [{path: 'a.txt', change: 'created', size: 3}],
    [next]: [{path: 'b.txt', change: 'created', size: 3}],
  })
})

it('takes the Snapshot of a Reply the app quit on when it starts again, so a Reply on another Branch adds no files to it', async () => {
  const root = send(null)
  await finish(root)

  const quit = send(root)
  await whenStarted(quit)
  aiWrites(quit, 'a.txt', 'one')

  launch()
  const other = send(root)
  await whenStarted(other)
  aiWrites(other, 'b.txt', 'two')
  await finish(other)

  expect(await listed()).toMatchObject({
    [quit]: [{path: 'a.txt', change: 'created', size: 3}],
  })
})

it('never gives a Reply that ended while the Tree had no files the files a later Reply wrote', async () => {
  const quiet = send(null)
  await finish(quiet)

  const writer = await sentFrom(quiet)
  aiWrites(writer, 'a.txt', 'one')
  await finish(writer)

  const branched = send(quiet)
  await whenStarted(branched)
  await finish(branched)

  expect(await listed()).toMatchObject({[quiet]: []})
})

function readAll(folder: string) {
  return Object.fromEntries(
    fs
      .readdirSync(folder, {recursive: true, withFileTypes: true})
      .filter(entry => entry.isFile())
      .map(entry => {
        const file = path.join(entry.parentPath, entry.name)

        return [
          path.relative(folder, file).split(path.sep).join('/'),
          fs.readFileSync(file, 'utf8'),
        ]
      })
  )
}

async function sentFrom(parentReplyId: string) {
  const replyId = send(parentReplyId)
  await whenStarted(replyId)

  return replyId
}

function systemPromptOf(replyId: string) {
  return startOf(replyId)?.request.systemPrompt ?? ''
}

function setUpWith(command: string | null) {
  db.update(schema.trees)
    .set({setupCommand: command})
    .where(eq(schema.trees.id, treeId))
    .run()
}

function promptOf(replyId: string) {
  const found = turns
    .list(treeId)
    .replies.find(reply => reply.id === replyId)?.promptId

  if (!found) throw new Error('No Prompt')

  return found
}

function failIgnoredListing() {
  const failingListing = path.join(userData, 'failing-listing')
  fs.writeFileSync(
    failingListing,
    `#!/bin/sh\nfor arg; do [ "$arg" = --directory ] && exit 1; done\nexec "${String(gitProgram)}" "$@"\n`,
    {mode: 0o755}
  )
  gitProgram = failingListing
}

describe('a Working copy per Thread', () => {
  it('gives a new Branch its own folder holding the files of the Reply it answers, and keeps each Branch’s writes and Snapshots to itself', async () => {
    const first = send(null)
    aiWrites(first, 'a.txt', 'one')
    await finish(first)

    const second = await sentFrom(first)
    aiWrites(second, 'a.txt', 'two')
    aiWrites(second, 'b.txt', 'second only')
    await finish(second)

    const branched = await sentFrom(first)
    aiWrites(branched, 'c.txt', 'branched only')
    await finish(branched)

    const third = await sentFrom(second)
    aiWrites(third, 'd.txt', 'third')
    await finish(third)

    expect(folderOf(second)).toBe(folderOf(first))
    expect(folderOf(third)).toBe(folderOf(first))
    expect(path.dirname(folderOf(branched))).toBe(
      path.join(userData, 'working-copies', treeId)
    )
    expect(readAll(folderOf(branched))).toEqual({
      'a.txt': 'one',
      'c.txt': 'branched only',
    })
    expect(readAll(folderOf(third))).toEqual({
      'a.txt': 'two',
      'b.txt': 'second only',
      'd.txt': 'third',
    })
    expect(await listed()).toEqual({
      [first]: [{path: 'a.txt', change: 'created', size: 3}],
      [second]: [
        {path: 'a.txt', change: 'edited', size: 3},
        {path: 'b.txt', change: 'created', size: 11},
      ],
      [branched]: [{path: 'c.txt', change: 'created', size: 13}],
      [third]: [{path: 'd.txt', change: 'created', size: 5}],
    })
    expect(failures).toEqual([])
  })

  it('makes no folder for a Thread that goes on, and has a Reply’s files on disk only at the leaf of its Thread', async () => {
    const first = send(null)
    aiWrites(first, 'a.txt', 'one')
    await finish(first)

    const second = await sentFrom(first)
    await finish(second)

    expect(inUserData()).toEqual(['tree-stores', 'trees'])
    expect((await treeFiles.listFiles(treeId, first))?.onDisk).toBe(false)
    expect((await treeFiles.listFiles(treeId, second))?.onDisk).toBe(true)

    const branched = await sentFrom(first)

    expect((await treeFiles.listFiles(treeId, branched))?.onDisk).toBe(false)

    await finish(branched)

    expect((await treeFiles.listFiles(treeId, branched))?.onDisk).toBe(true)
    expect((await treeFiles.listFiles(treeId, second))?.onDisk).toBe(true)
  })

  it('brings the files a Snapshot leaves out into a new Branch’s folder, and tells the AI nothing is missing once they all came', async () => {
    const first = send(null)
    aiWrites(first, '.gitignore', 'secrets/\n')
    aiWrites(first, 'node_modules/left-pad/index.js', 'pad')
    aiWrites(first, 'secrets/.env', 'KEY=1')
    await finish(first)
    await finish(await sentFrom(first))

    const branched = await sentFrom(first)

    expect(readAll(folderOf(branched))).toEqual({
      '.gitignore': 'secrets/\n',
      'node_modules/left-pad/index.js': 'pad',
      'secrets/.env': 'KEY=1',
    })
    expect(systemPromptOf(branched)).not.toMatch(
      /didn’t come|may not have come|earlier reply’s files/
    )
  })

  it.skipIf(process.platform === 'win32')(
    'keeps a Thread’s System prompt the same once a file that didn’t come is made again',
    async () => {
      const first = send(null)
      aiWrites(first, '.gitignore', 'locked.txt\n')
      aiWrites(first, 'locked.txt', 'unreadable')
      fs.chmodSync(path.join(folderOf(first), 'locked.txt'), 0o200)
      await finish(first)
      await finish(await sentFrom(first))

      const branched = await sentFrom(first)

      expect(systemPromptOf(branched)).toContain('didn’t come: locked.txt.')

      aiWrites(branched, 'locked.txt', 'rebuilt')
      await finish(branched)
      const next = await sentFrom(branched)

      expect(systemPromptOf(next)).toBe(systemPromptOf(branched))
    }
  )

  it('tells a new Branch’s AI that left-out files may not have come once the folder of the Reply it answers went with a deleted leaf, and keeps telling its Thread', async () => {
    const first = send(null)
    await finish(first)
    await finish(await sentFrom(first))
    const branched = await sentFrom(first)
    aiWrites(branched, 'node_modules/left-pad/index.js', 'pad')
    await finish(branched)
    const leaf = await sentFrom(branched)
    await finish(leaf)
    turns.deletePrompt(treeId, promptOf(leaf))

    const again = await sentFrom(branched)

    expect(fs.existsSync(path.join(folderOf(again), 'node_modules'))).toBe(
      false
    )
    expect(systemPromptOf(again)).toMatch(/may not have come/)

    await finish(again)

    expect(systemPromptOf(await sentFrom(again))).toBe(systemPromptOf(again))
  })

  it.skipIf(process.platform === 'win32')(
    'tells a new Branch’s AI that left-out files may not have come when git can’t list them, and reports why',
    async () => {
      const first = send(null)
      aiWrites(first, 'node_modules/left-pad/index.js', 'pad')
      await finish(first)
      await finish(await sentFrom(first))

      failIgnoredListing()
      const branched = await sentFrom(first)

      expect(systemPromptOf(branched)).toMatch(/may not have come/)
      expect(failures).toMatchObject([
        {cmd: expect.stringContaining('--directory')},
      ])
    }
  )

  it('fills a new Branch from an earlier Snapshot when the one of the Reply it answers failed, and tells its AI so', async () => {
    const first = send(null)
    aiWrites(first, 'a.txt', 'one')
    await finish(first)

    const program = gitProgram
    gitProgram = null
    const second = await sentFrom(first)
    aiWrites(second, 'b.txt', 'two')
    await finish(second)
    await finish(await sentFrom(second))
    gitProgram = program

    const branched = await sentFrom(second)

    expect(readAll(folderOf(branched))).toEqual({'a.txt': 'one'})
    expect(systemPromptOf(branched)).toMatch(/earlier reply’s files/)
  })

  it('brings no left-out files into a new Branch from a folder a Reply is writing in, names each to its AI, and brings them once that Reply ends', async () => {
    const first = send(null)
    aiWrites(first, 'node_modules/left-pad/index.js', 'pad')
    await finish(first)
    const writing = await sentFrom(first)

    const branched = await sentFrom(first)

    expect(readAll(folderOf(branched))).toEqual({})
    expect(systemPromptOf(branched)).toContain('didn’t come: node_modules.')

    await finish(writing)
    const later = await sentFrom(first)

    expect(readAll(folderOf(later))).toEqual({
      'node_modules/left-pad/index.js': 'pad',
    })
  })

  it('tells each Branch’s AI where the other Branches’ folders are, and nothing of missing files while the Tree has none', async () => {
    const first = send(null)
    await finish(first)
    const second = await sentFrom(first)
    await finish(second)
    const branched = await sentFrom(first)

    const trees = path.join(userData, 'trees', treeId)
    const copies = path.join(userData, 'working-copies', treeId)

    expect(systemPromptOf(branched)).toContain(
      `${trees} and the others inside ${copies}.`
    )
    expect(systemPromptOf(second)).toContain(`: the folders inside ${copies}.`)
    expect(systemPromptOf(branched)).not.toMatch(
      /didn’t come|may not have come|earlier reply’s files/
    )
  })

  it('deletes a Working copy with the leaf of its Thread and keeps the others, and the next Branch there gets a new one', async () => {
    const first = send(null)
    aiWrites(first, 'a.txt', 'one')
    await finish(first)
    const second = await sentFrom(first)
    await finish(second)
    const branched = await sentFrom(first)
    await finish(branched)
    const branchedFolder = folderOf(branched)

    turns.deletePrompt(treeId, promptOf(branched))

    await expect.poll(() => fs.existsSync(branchedFolder)).toBe(false)
    expect(fs.existsSync(folderOf(first))).toBe(true)
    expect((await treeFiles.listFiles(treeId, second))?.onDisk).toBe(true)

    const again = await sentFrom(first)

    expect(folderOf(again)).not.toBe(folderOf(first))
    expect(readAll(folderOf(again))).toEqual({'a.txt': 'one'})
  })

  it('fails a new Branch whose folder can’t be filled in plain words, and reports what went wrong', async () => {
    const first = send(null)
    aiWrites(first, 'a.txt', 'one')
    await finish(first)
    await finish(await sentFrom(first))

    gitProgram = path.join(userData, 'vendor', 'git', 'gone', 'git')
    const branched = send(first)

    await expect
      .poll(
        () =>
          turns.list(treeId).replies.find(reply => reply.id === branched)
            ?.failure
      )
      .toEqual({
        code: 'working-copy-failed',
        message: 'This Branch’s files couldn’t be set up. Retry to try again.',
      })
    expect(failures[0]).toMatchObject({
      code: 'ENOENT',
      cmd: expect.stringContaining(' read-tree '),
    })
    expect(startOf(branched)).toBeNull()
  })

  it('fills a new Branch’s folder on its Retry once it couldn’t be filled', async () => {
    const first = send(null)
    aiWrites(first, 'a.txt', 'one')
    await finish(first)
    await finish(await sentFrom(first))

    const git = gitProgram
    gitProgram = path.join(userData, 'vendor', 'git', 'gone', 'git')
    const branched = send(first)

    await expect
      .poll(
        () =>
          turns.list(treeId).replies.find(reply => reply.id === branched)
            ?.status
      )
      .toBe('failed')

    gitProgram = git
    turns.retry(treeId, branched)
    await whenStarted(branched)

    expect(readAll(folderOf(branched))).toEqual({'a.txt': 'one'})
  })

  it.skipIf(process.platform === 'win32')(
    'takes no Snapshot of a new Branch whose folder git couldn’t fill, and has none of its files on disk',
    async () => {
      const first = send(null)
      aiWrites(first, 'a.txt', 'one')
      await finish(first)
      await finish(await sentFrom(first))

      const failingReadTree = path.join(userData, 'failing-read-tree')
      fs.writeFileSync(
        failingReadTree,
        `#!/bin/sh\nfor arg; do [ "$arg" = read-tree ] && exit 1; done\nexec "${String(gitProgram)}" "$@"\n`,
        {mode: 0o755}
      )
      gitProgram = failingReadTree
      const branched = send(first)

      await expect
        .poll(() => savedSnapshot(branched)?.noSnapshot)
        .toBe('failed')
      expect((await treeFiles.listFiles(treeId, branched))?.onDisk).toBe(false)
    }
  )

  it('runs the Tree’s Setup command in each new Branch’s folder, never in the Tree’s first, and tells the AI when it failed', async () => {
    const printFolder = process.platform === 'win32' ? 'cd' : 'pwd'
    setUpWith(`echo ran> setup.txt && ${printFolder} >> setup.txt`)

    const first = send(null)
    await finish(first)
    const second = await sentFrom(first)
    await finish(second)
    const branched = await sentFrom(first)

    expect(fs.existsSync(path.join(folderOf(first), 'setup.txt'))).toBe(false)

    const [ran, ranIn] = fs
      .readFileSync(path.join(folderOf(branched), 'setup.txt'), 'utf8')
      .split(/\r?\n/)
      .map(line => line.trimEnd())

    expect(ran).toBe('ran')
    expect(fs.realpathSync.native(ranIn ?? '')).toBe(
      fs.realpathSync.native(folderOf(branched))
    )
    expect(systemPromptOf(branched)).not.toMatch(/setup command/)

    setUpWith('echo no such tool>&2 && exit 3')
    await finish(branched)

    const failing = await sentFrom(first)

    expect(systemPromptOf(failing)).toContain(
      'When this folder was made, the user’s setup command for new folders failed: exit code 3, ending “no such tool”'
    )
  })
})

function handWrites(replyId: string, name: string, text: string) {
  const file = path.join(folderOf(replyId), name)
  fs.mkdirSync(path.dirname(file), {recursive: true})
  fs.writeFileSync(file, text)
}

function userEditOf(replyId: string) {
  const promptId = promptOf(replyId)

  return turns.list(treeId).prompts.find(prompt => prompt.id === promptId)
    ?.userEdit
}

function userEdited() {
  return published.filter(event => event.type === 'USER_EDITED')
}

describe('User edits', () => {
  it('sends the files the user wrote, edited and deleted by hand since the last Reply with the next Prompt, saves them on it, says so, and leaves them out of that Reply’s own changes', async () => {
    const first = send(null)
    aiWrites(first, 'a.txt', 'one')
    aiWrites(first, 'b.txt', 'two')
    await finish(first)

    handWrites(first, 'a.txt', 'one, by hand')
    handWrites(first, 'c.txt', 'new')
    fs.rmSync(path.join(folderOf(first), 'b.txt'))

    const second = await sentFrom(first)
    aiWrites(second, 'd.txt', 'ai')
    await finish(second)

    const files = [
      {path: 'a.txt', change: 'edited', size: 12},
      {path: 'b.txt', change: 'deleted', size: null},
      {path: 'c.txt', change: 'created', size: 3},
    ]

    expect(startOf(second)?.request.prompt.userEdit).toEqual([
      {path: 'a.txt', change: 'edited'},
      {path: 'b.txt', change: 'deleted'},
      {path: 'c.txt', change: 'created'},
    ])
    expect(userEditOf(second)).toEqual(files)
    expect(userEdited()).toEqual([
      {type: 'USER_EDITED', treeId, promptId: promptOf(second), files},
    ])
    expect(await listed()).toMatchObject({
      [second]: [{path: 'd.txt', change: 'created', size: 2}],
    })
    expect(failures).toEqual([])
  })

  it('sends and saves no User edit with a Prompt after none, and says nothing', async () => {
    const first = send(null)
    aiWrites(first, 'a.txt', 'one')
    await finish(first)

    const second = await sentFrom(first)

    expect(startOf(second)?.request.prompt).not.toHaveProperty('userEdit')
    expect(userEditOf(second)).toEqual([])
    expect(userEdited()).toEqual([])
  })

  it('sends a Retry its Prompt’s User edit again, never counting the failed Reply’s writes as the user’s', async () => {
    const first = send(null)
    aiWrites(first, 'a.txt', 'one')
    await finish(first)
    handWrites(first, 'by-hand.txt', 'mine')

    const second = await sentFrom(first)
    aiWrites(second, 'half.txt', 'half')
    await finish(second, 'failed')
    hostCommands = []

    turns.retry(treeId, second)
    await whenStarted(second)
    aiWrites(second, 'whole.txt', 'whole')
    await finish(second)

    expect(startOf(second)?.request.prompt.userEdit).toEqual([
      {path: 'by-hand.txt', change: 'created'},
    ])
    expect(userEditOf(second)).toEqual([
      {path: 'by-hand.txt', change: 'created', size: 4},
    ])
    expect(userEdited()).toHaveLength(1)
    expect(await listed()).toMatchObject({
      [second]: [
        {path: 'half.txt', change: 'created', size: 4},
        {path: 'whole.txt', change: 'created', size: 5},
      ],
    })
  })

  it('keeps the User edit on a new Prompt that replaces a failed one, and sends it again', async () => {
    const first = send(null)
    aiWrites(first, 'a.txt', 'one')
    await finish(first)
    handWrites(first, 'by-hand.txt', 'mine')

    const failed = await sentFrom(first)
    await finish(failed, 'failed')

    const replacing = await sentFrom(first)

    expect(startOf(replacing)?.request.prompt.userEdit).toEqual([
      {path: 'by-hand.txt', change: 'created'},
    ])
    expect(userEditOf(replacing)).toEqual([
      {path: 'by-hand.txt', change: 'created', size: 4},
    ])
  })

  it('tells a new Prompt that replaces a failed one what the user changed since that Reply, joined to the User edit it kept, and still counts the failed Reply’s writes in its Reply’s changes', async () => {
    const first = send(null)
    aiWrites(first, 'a.txt', 'one')
    aiWrites(first, 'b.txt', 'two')
    await finish(first)
    handWrites(first, 'by-hand.txt', 'mine')
    handWrites(first, 'gone.txt', 'soon')

    const failed = await sentFrom(first)
    aiWrites(failed, 'half.txt', 'half')
    await finish(failed, 'failed')

    handWrites(failed, 'by-hand.txt', 'mine, again')
    handWrites(failed, 'after.txt', 'later')
    fs.rmSync(path.join(folderOf(failed), 'gone.txt'))
    fs.rmSync(path.join(folderOf(failed), 'b.txt'))

    const replacing = await sentFrom(first)
    aiWrites(replacing, 'whole.txt', 'whole')
    await finish(replacing)

    const files = [
      {path: 'after.txt', change: 'created', size: 5},
      {path: 'b.txt', change: 'deleted', size: null},
      {path: 'by-hand.txt', change: 'created', size: 11},
    ]

    expect(startOf(replacing)?.request.prompt.userEdit).toEqual([
      {path: 'after.txt', change: 'created'},
      {path: 'b.txt', change: 'deleted'},
      {path: 'by-hand.txt', change: 'created'},
    ])
    expect(userEditOf(replacing)).toEqual(files)
    expect(userEdited().at(-1)).toEqual({
      type: 'USER_EDITED',
      treeId,
      promptId: promptOf(replacing),
      files,
    })
    expect(await listed()).toMatchObject({
      [replacing]: [
        {path: 'after.txt', change: 'created'},
        {path: 'b.txt', change: 'deleted'},
        {path: 'by-hand.txt', change: 'edited'},
        {path: 'gone.txt', change: 'deleted'},
        {path: 'half.txt', change: 'created'},
        {path: 'whole.txt', change: 'created'},
      ],
    })
    expect(failures).toEqual([])
  })

  it.skipIf(process.platform === 'win32')(
    'starts the Reply with no User edit when it can’t be saved, and reports why',
    async () => {
      const first = send(null)
      aiWrites(first, 'a.txt', 'one')
      await finish(first)
      handWrites(first, 'by-hand.txt', 'mine')

      const failingUserEdit = path.join(userData, 'failing-user-edit')
      fs.writeFileSync(
        failingUserEdit,
        `#!/bin/sh\nfor arg; do case "$arg" in refs/uz/user-edits/*) exit 1;; esac; done\nexec "${String(gitProgram)}" "$@"\n`,
        {mode: 0o755}
      )
      gitProgram = failingUserEdit
      const second = await sentFrom(first)

      expect(startOf(second)?.request.prompt).not.toHaveProperty('userEdit')
      expect(userEdited()).toEqual([])
      expect(failures).toMatchObject([
        {cmd: expect.stringContaining('refs/uz/user-edits/')},
      ])
    }
  )

  it('counts a new Branch’s files from the Reply it answers, never from a User edit made in another Branch', async () => {
    const first = send(null)
    aiWrites(first, 'a.txt', 'one')
    await finish(first)
    handWrites(first, 'by-hand.txt', 'mine')
    await finish(await sentFrom(first))

    const branched = await sentFrom(first)
    await finish(branched)

    expect(readAll(folderOf(branched))).toEqual({'a.txt': 'one'})
    expect(await listed()).toMatchObject({[branched]: []})
  })
})

async function filesAt(replyId: string) {
  const list = await treeFiles.listFiles(treeId, replyId)

  return list?.files.map(({path: filePath, change, size}) => ({
    path: filePath,
    change,
    size,
  }))
}

/** Holds each staging until released or the test ends, and counts them. */
function holdStaging() {
  const log = path.join(userData, 'stagings')
  const released = path.join(userData, 'released')
  const holding = path.join(userData, 'holding-git')
  fs.writeFileSync(log, '')
  fs.writeFileSync(
    holding,
    `#!/bin/sh
for arg; do
  if [ "$arg" = write-tree ]; then
    echo >> "${log}"
    n=$(wc -l < "${log}" | tr -d ' ')
    while [ ! -f "${released}-$n" ] && [ ! -f "${released}-all" ] && [ -d "${userData}" ]; do sleep 0.01; done
  fi
done
exec "${String(gitProgram)}" "$@"
`,
    {mode: 0o755}
  )
  gitProgram = holding

  return {
    started: () => fs.readFileSync(log, 'utf8').length,
    release: (nth: number) => {
      fs.writeFileSync(`${released}-${nth}`, '')
    },
    releaseAll: () => {
      fs.writeFileSync(`${released}-all`, '')
    },
  }
}

async function showLeaf(replyId: string) {
  treeFiles.showFiles({treeId, replyId})
  await expect.poll(watchedFolders).toEqual([folderOf(replyId)])
}

describe('the leaf’s folder as it is now', () => {
  it('lists what the user changed by hand before any Prompt, keeps the Reply’s changes for the rest, and describes a file the user wrote as on disk, with a preview', async () => {
    const first = send(null)
    aiWrites(first, 'a.txt', 'one')
    aiWrites(first, 'b.txt', 'two')
    aiWrites(first, 'c.txt', 'three')
    await finish(first)

    const second = await sentFrom(first)
    aiWrites(second, 'b.txt', 'two more')
    fs.rmSync(path.join(folderOf(second), 'c.txt'))
    aiWrites(second, 'd.txt', 'four')
    await finish(second)

    handWrites(second, 'a.txt', 'one by hand')
    handWrites(second, 'e.txt', 'five')
    fs.rmSync(path.join(folderOf(second), 'd.txt'))

    expect(await filesAt(second)).toEqual([
      {path: 'a.txt', change: 'edited', size: 11},
      {path: 'b.txt', change: 'edited', size: 8},
      {path: 'c.txt', change: 'deleted', size: 5},
      {path: 'd.txt', change: 'deleted', size: 4},
      {path: 'e.txt', change: 'created', size: 4},
    ])
    expect(await filesAt(first)).toEqual([
      {path: 'a.txt', change: 'created', size: 3},
      {path: 'b.txt', change: 'created', size: 3},
      {path: 'c.txt', change: 'created', size: 5},
    ])

    const listing = await treeFiles.listFiles(treeId, second)
    const written = listing?.files.find(file => file.path === 'e.txt')

    expect(
      await treeFiles.describeFile(written?.id ?? '0'.repeat(32))
    ).toMatchObject({path: 'e.txt', preview: 'text', onDisk: true})
  })

  it('watches the shown leaf’s folder without what git ignores, a nested repository’s included, says it changed only once git sees a change, and stops watching a folder git began ignoring', async () => {
    const first = send(null)
    aiWrites(first, 'a.txt', 'one')
    aiWrites(first, '.gitignore', 'coverage/\nout/\n')
    await finish(first)
    handWrites(first, 'coverage/lcov.info', 'covered')
    execFileSync(String(gitProgram), [
      'init',
      '--quiet',
      path.join(folderOf(first), 'vendor', 'lib'),
    ])
    handWrites(first, 'vendor/lib/.gitignore', 'tmp/\n')
    handWrites(first, 'vendor/lib/tmp/lib.o', 'built')

    await showLeaf(first)
    await filesAt(first)
    const [watcher] = watched()

    expect(
      [
        'coverage/lcov.info',
        'build/app.js',
        'vendor/lib/tmp/lib.o',
        'vendor/lib/lib.c',
        'out/app.js',
        'a.txt',
      ].filter(name => watcher?.ignored(name) === true)
    ).toEqual(['coverage/lcov.info', 'build/app.js', 'vendor/lib/tmp/lib.o'])

    published = []
    handWrites(first, 'out/app.js', 'built')
    watcher?.changed(path.join('out', 'app.js'))

    await expect.poll(() => watched()[0]?.ignored('out/app.js')).toBe(true)
    expect(published).toEqual([])

    handWrites(first, 'a.txt', 'one by hand')
    watched()[0]?.changed('a.txt')

    await expect
      .poll(() => published)
      .toEqual([{type: 'FOLDER_CHANGED', treeId}])
  })

  it.skipIf(process.platform === 'win32')(
    'keeps the shown leaf’s watcher, skipping what git ignored, when git can’t list what it ignores again, and reports why',
    async () => {
      const first = send(null)
      aiWrites(first, 'a.txt', 'one')
      aiWrites(first, '.gitignore', 'coverage/\nout/\n')
      await finish(first)
      handWrites(first, 'coverage/lcov.info', 'covered')
      await showLeaf(first)
      await filesAt(first)
      const [watcher] = watched()

      failIgnoredListing()
      handWrites(first, 'out/app.js', 'built')
      watcher?.changed(path.join('out', 'app.js'))

      await expect
        .poll(() => failures)
        .toMatchObject([{cmd: expect.stringContaining('--directory')}])
      await filesAt(first)

      expect(watched()).toEqual([watcher])
    }
  )

  it.skipIf(process.platform === 'win32')(
    'stages the shown leaf’s folder once more for all the changes that come while it is staged, as they go on coming',
    async () => {
      const first = send(null)
      aiWrites(first, 'a.txt', 'one')
      await finish(first)
      await showLeaf(first)
      await filesAt(first)
      const staging = holdStaging()
      vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'Date']})

      function changesBy(text: string) {
        handWrites(first, 'a.txt', text)
        watched()[0]?.changed('a.txt')
        vi.advanceTimersByTime(250)
      }

      changesBy('two')
      await expect.poll(staging.started).toBe(1)
      changesBy('three')
      changesBy('four')
      changesBy('five')
      staging.release(1)
      await expect.poll(staging.started).toBe(2)
      handWrites(first, 'a.txt', 'six')
      watched()[0]?.changed('a.txt')
      vi.useRealTimers()
      staging.releaseAll()

      await expect
        .poll(() => published.filter(event => event.type === 'FOLDER_CHANGED'))
        .toHaveLength(4)
      expect(staging.started()).toBe(2)
    }
  )

  it.skipIf(process.platform === 'win32')(
    'stages the shown leaf’s folder again only after its watcher saw a change, or 10 s on, or while it isn’t watched',
    async () => {
      const first = send(null)
      aiWrites(first, 'a.txt', 'one')
      await finish(first)
      await showLeaf(first)
      const staging = holdStaging()
      staging.releaseAll()
      vi.useFakeTimers({toFake: ['performance']})

      await filesAt(first)
      await filesAt(first)

      expect(staging.started()).toBe(1)

      handWrites(first, 'a.txt', 'one more')
      watched()[0]?.changed('a.txt')
      await expect
        .poll(() => published)
        .toContainEqual({type: 'FOLDER_CHANGED', treeId})

      expect(await filesAt(first)).toEqual([
        {path: 'a.txt', change: 'edited', size: 8},
      ])
      expect(staging.started()).toBe(2)

      vi.advanceTimersByTime(10_001)
      await filesAt(first)

      expect(staging.started()).toBe(3)

      handWrites(first, 'a.txt', 'one again')
      watched()[0]?.changed('a.txt')

      expect(await filesAt(first)).toEqual([
        {path: 'a.txt', change: 'edited', size: 9},
      ])
      expect(staging.started()).toBe(4)

      treeFiles.showFiles(null)
      await filesAt(first)
      handWrites(first, 'a.txt', 'two')

      expect(await filesAt(first)).toEqual([
        {path: 'a.txt', change: 'edited', size: 3},
      ])
    }
  )

  it('watches nothing while the file tree shows an earlier Turn, none, or a deleted Tree, even as the leaf is listed', async () => {
    const first = send(null)
    aiWrites(first, 'a.txt', 'one')
    await finish(first)
    const second = await sentFrom(first)
    await finish(second)

    await showLeaf(second)
    treeFiles.showFiles({treeId, replyId: first})
    await filesAt(second)

    expect(watchedFolders()).toEqual([])

    await showLeaf(second)
    treeFiles.showFiles(null)

    expect(watchedFolders()).toEqual([])

    await showLeaf(second)
    treeFiles.treeDeleted(treeId)
    await filesAt(second)

    expect(watchedFolders()).toEqual([])
  })

  it('reports why the shown leaf’s watcher failed, and watches it again when its files are listed', async () => {
    const first = send(null)
    aiWrites(first, 'a.txt', 'one')
    await finish(first)
    await showLeaf(first)

    watched()[0]?.fail(new Error('EMFILE'))

    expect(watchedFolders()).toEqual([])
    expect(failures).toMatchObject([
      {message: 'Watching the folder failed: EMFILE'},
    ])

    await filesAt(first)

    expect(watchedFolders()).toEqual([folderOf(first)])
  })

  it.skipIf(process.platform === 'win32')(
    'watches no leaf while a Reply runs in its folder, stages none of its writes, and watches it once its Snapshot is listed',
    async () => {
      const first = send(null)
      aiWrites(first, 'a.txt', 'one')
      await finish(first, 'failed')
      await showLeaf(first)
      const staging = holdStaging()
      staging.releaseAll()

      turns.retry(treeId, first)
      aiWrites(first, 'a.txt', 'one more')
      watched()[0]?.changed('a.txt')

      await expect.poll(watchedFolders).toEqual([])
      expect(staging.started()).toBe(0)

      await finish(first)
      const second = await sentFrom(first)
      treeFiles.showFiles({treeId, replyId: second})
      const before = staging.started()
      aiWrites(second, 'b.txt', 'two')
      await filesAt(second)

      expect(watchedFolders()).toEqual([])
      expect(staging.started()).toBe(before)
      expect(published).not.toContainEqual({type: 'FOLDER_CHANGED', treeId})

      await finish(second)
      await filesAt(second)

      expect(watchedFolders()).toEqual([folderOf(second)])
    }
  )
})
