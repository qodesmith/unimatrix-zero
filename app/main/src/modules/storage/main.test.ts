import type {Attachments} from '#modules/attachments/main'
import type {Database} from '#modules/database/main'
import type {TreeFiles} from '#modules/tree-files/main'
import type {Turns} from '#modules/turns/main'
import type {Storage} from './main'
import type {HostCommand} from '@uz/contract/host'
import type {ProviderId} from '@uz/contract/providers'

import {createAttachments} from '#modules/attachments/main'
import {openDatabase, schema} from '#modules/database/main'
import {createTreeFiles} from '#modules/tree-files/main'
import {createTrees} from '#modules/trees/main'
import {createTurns} from '#modules/turns/main'
import {fromPartial} from '@total-typescript/shoehorn'
import {MIB} from '@uz/contract/sizes'
import {DEFAULT_TREE_TOOLS} from '@uz/contract/tools'
import {eq} from 'drizzle-orm'
import {execFileSync} from 'node:child_process'
import {randomUUIDv7} from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, describe, expect, inject, it, vi} from 'vitest'

import {createStorage} from './main'

const migrationsFolder = path.resolve(import.meta.dirname, '../../../drizzle')

const VENDOR_PROGRAM = {program: null, configDir: '/config'}

const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d,
])

const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10])

let db: Database
let userData: string
let attachmentsDir: string
let linksDir: string
let hostCommands: HostCommand[]
let failures: Error[]
let retries: (() => void)[]
let launches: (() => void)[]
let snapshots: Promise<void>[]
let treeFiles: TreeFiles
let turns: Turns
let attachments: Attachments
let storage: Storage

const hosts = {
  ready: () => true,
  send: (_provider: string, command: HostCommand) => {
    hostCommands.push(command)
  },
}

beforeEach(() => {
  db = openDatabase({file: ':memory:', migrationsFolder})
  userData = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-storage-'))
  attachmentsDir = path.join(userData, 'attachments')
  linksDir = path.join(userData, 'tree-attachments')
  hostCommands = []
  failures = []
  retries = []
  launches = []
  snapshots = []

  attachments = createAttachments({
    db,
    dir: attachmentsDir,
    links: linksDir,
    droppedPath: () => null,
    extract: async () => ({
      type: 'read',
      format: 'pdf',
      text: 'Quarterly numbers',
      pageImages: [],
      imagesStopped: false,
    }),
  })

  treeFiles = newTreeFiles()

  turns = createTurns({
    db,
    publish: () => undefined,
    hosts,
    vendorProgramFor: () => VENDOR_PROGRAM,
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
    attachmentDirs: {store: attachmentsDir, links: linksDir},
    now: () => new Date(),
    onTurnsChanged: () => undefined,
    onReplyFinished: finished =>
      snapshots.push(treeFiles.replyFinished(finished)),
    toolLibrariesFor: () => ({skills: [], skillRoots: [], mcpServers: []}),
  })

  storage = newStorage()
})

/** A new one stands for the next launch: it knows nothing the last one did. */
function newTreeFiles() {
  return createTreeFiles({
    db,
    userData,
    tempDir: path.join(userData, 'file-copies'),
    desktop: fromPartial({platform: process.platform}),
    publish: () => undefined,
    onFailure: error => failures.push(error),
    gitProgram: () => inject('gitProgram'),
    onWaitingForGit: () => undefined,
  })
}

function newStorage(files: TreeFiles = treeFiles) {
  return createStorage({
    db,
    userData,
    treeFiles: files,
    attachments,
    hosts,
    vendorProgramFor: () => VENDOR_PROGRAM,
    streaming: () => turns.streaming().length > 0,
    desktop: {reveal: () => undefined, platform: 'darwin'},
    onFailure: error => failures.push(error),
    later: run => retries.push(run),
    afterLaunch: run => launches.push(run),
  })
}

/** Git writes objects read-only, and Windows won't delete a read-only file. */
function removeWritable(folder: string) {
  const entries = fs.readdirSync(folder, {recursive: true, withFileTypes: true})

  for (const entry of entries) {
    if (entry.isFile()) {
      fs.chmodSync(path.join(entry.parentPath, entry.name), 0o600)
    }
  }

  fs.rmSync(folder, {recursive: true, force: true})
}

afterEach(async () => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  await Promise.all(snapshots)
  await storage.settled()
  db.$client.close()
  removeWritable(userData)
})

function newTree() {
  const treeId = createTrees(db).create(new Date(), '', DEFAULT_TREE_TOOLS).id
  attachments.makeTreeLinks([treeId])

  return treeId
}

function startOf(replyId: string) {
  const started = hostCommands.find(
    command =>
      command.type === 'reply.start' && command.request.replyId === replyId
  )

  return started?.type === 'reply.start' ? started.request : null
}

async function send(
  treeId: string,
  parentReplyId: string | null,
  attachmentIds: string[] = [],
  provider: ProviderId = 'claude'
) {
  const sent = turns.sendPrompt({
    model: {provider, model: 'fake'},
    treeId,
    parentReplyId,
    text: 'Hi',
    attachmentIds,
  })

  if (!sent) throw new Error('The Reply it answers is gone')

  await expect.poll(() => startOf(sent.reply.id)).not.toBeNull()

  return {promptId: sent.prompt.id, replyId: sent.reply.id}
}

function aiWrites(replyId: string, name: string, text: string) {
  const folder = startOf(replyId)?.workingCopy ?? ''
  fs.writeFileSync(path.join(folder, name), text)
}

async function finish(
  treeId: string,
  replyId: string,
  provider: ProviderId = 'claude'
) {
  turns.hostEvent(provider, {
    type: 'RUN_FINISHED',
    treeId,
    replyId,
    status: 'complete',
  })
  await Promise.all(snapshots)
}

async function paste(
  name: string,
  bytes: Uint8Array<ArrayBuffer>,
  shrunk?: Uint8Array
) {
  return attachments.add({type: 'pasted', name, bytes}, shrunk)
}

function pdf(text: string) {
  return new TextEncoder().encode(`%PDF-1.4\n${text}`)
}

function sha256Of(attachmentId: string) {
  return path.basename(
    path.dirname(attachments.original(attachmentId)?.path ?? '')
  )
}

function onDisk(folder: string): number {
  const stats = fs.lstatSync(folder)
  const own = stats.blocks ? stats.blocks * 512 : stats.size

  if (!stats.isDirectory()) return own

  return fs
    .readdirSync(folder)
    .reduce((sum, name) => sum + onDisk(path.join(folder, name)), own)
}

function keepSession(
  sessionId: string,
  bytes: number,
  provider: ProviderId = 'claude'
) {
  db.insert(schema.sessionEntries)
    .values({
      provider,
      projectKey: 'project',
      sessionId,
      subpath: '',
      position: 0,
      entry: Buffer.alloc(bytes),
    })
    .run()
}

function sessionOf(replyId: string, sessionId: string) {
  db.update(schema.replies)
    .set({sessionId})
    .where(eq(schema.replies.id, replyId))
    .run()
}

function keptSessions() {
  const ids = [
    ...db
      .select({sessionId: schema.sessionEntries.sessionId})
      .from(schema.sessionEntries)
      .all(),
    ...db
      .select({sessionId: schema.compactions.sessionId})
      .from(schema.compactions)
      .all(),
  ].map(({sessionId}) => sessionId)

  return [...new Set(ids)].toSorted()
}

function sessionDeletes() {
  return hostCommands.filter(command => command.type === 'session.delete')
}

function git(store: string, args: string[], input = '', index?: string) {
  return execFileSync(inject('gitProgram'), args, {
    env: {
      ...process.env,
      GIT_DIR: store,
      ...(index === undefined ? {} : {GIT_INDEX_FILE: index}),
    },
    input,
    encoding: 'utf8',
  })
}

function hasObject(store: string, object: string) {
  try {
    git(store, ['cat-file', '-e', object])

    return true
  } catch {
    return false
  }
}

function snapshotOf(replyId: string) {
  const row = db
    .select({snapshotCommit: schema.replies.snapshotCommit})
    .from(schema.replies)
    .where(eq(schema.replies.id, replyId))
    .get()

  return row?.snapshotCommit ?? ''
}

/**
 * Git prunes an unreachable object by its loose file's mtime, or by the one a
 * cruft pack's `.mtimes` records after its 12-byte header.
 */
function ageUnreachable(store: string) {
  const objects = path.join(store, 'objects')
  const longAgo = new Date('2026-01-01T00:00:00.000Z')

  for (const folder of fs.readdirSync(objects)) {
    if (!/^[\da-f]{2}$/u.test(folder)) continue

    for (const name of fs.readdirSync(path.join(objects, folder))) {
      fs.utimesSync(path.join(objects, folder, name), longAgo, longAgo)
    }
  }

  const packs = path.join(objects, 'pack')

  for (const name of fs.readdirSync(packs)) {
    if (!name.endsWith('.mtimes')) continue

    const file = path.join(packs, name)
    const mtimes = fs.readFileSync(file)
    const trailer = mtimes.readUInt32BE(8) === 2 ? 64 : 40

    for (let at = 12; at < mtimes.length - trailer; at += 4) {
      mtimes.writeUInt32BE(longAgo.getTime() / 1000, at)
    }

    fs.chmodSync(file, 0o600)
    fs.writeFileSync(file, mtimes)
  }
}

const LARGE = 100 * MIB

function aiWritesLarge(replyId: string, name: string, start: string) {
  aiWrites(replyId, name, start)
  fs.truncateSync(path.join(startOf(replyId)?.workingCopy ?? '', name), LARGE)
}

function largeFilesFolderOf(treeId: string) {
  return path.join(userData, 'tree-stores', `${treeId}.large-files`)
}

function largeFilesIn(treeId: string) {
  return fs.readdirSync(largeFilesFolderOf(treeId)).toSorted()
}

function pointerAt(store: string, commit: string, name: string) {
  return git(store, ['rev-parse', `${commit}:${name}`]).trim()
}

function largeHashAt(store: string, commit: string, name: string) {
  return (
    /sha256 (?<hash>[\da-f]{64})/u.exec(
      git(store, ['cat-file', 'blob', pointerAt(store, commit, name)])
    )?.groups?.hash ?? ''
  )
}

describe('the figure for a Tree', () => {
  it('counts a file under two names once, with its shrunk copy and Extractions, and nothing another Tree also carries', async () => {
    const own = newTree()
    const other = newTree()
    const report = await paste('report.pdf', pdf('report'))
    const copy = await paste('copy.pdf', pdf('report'))
    const photo = await paste('photo.png', PNG, JPEG)
    const shared = await paste('shared.pdf', pdf('shared'))
    const sharedAgain = await paste('shared.pdf', pdf('shared'))

    await send(own, null, [report.id, copy.id, photo.id, shared.id])
    await send(other, null, [sharedAgain.id])

    const {trees, fileManager} = await storage.overview()
    const ownFigure = trees.find(tree => tree.treeId === own)?.breakdown
    const otherFigure = trees.find(tree => tree.treeId === other)?.breakdown
    const extractions = path.join(attachmentsDir, 'extractions')

    expect(ownFigure).toMatchObject({
      attachments: pdf('report').byteLength + PNG.byteLength + JPEG.byteLength,
      extractions: onDisk(path.join(extractions, sha256Of(report.id))),
    })
    expect(otherFigure).toMatchObject({attachments: 0, extractions: 0})
    expect(fileManager).toBe('finder')
  })

  it('counts a file several Trees carry once when deleting them together frees it', async () => {
    const one = newTree()
    const other = newTree()
    const third = newTree()
    const shared = await paste('shared.pdf', pdf('shared'))
    const sharedAgain = await paste('shared.pdf', pdf('shared'))
    const kept = await paste('kept.pdf', pdf('kept'))
    const keptAgain = await paste('kept.pdf', pdf('kept'))

    await send(one, null, [shared.id, kept.id])
    await send(other, null, [sharedAgain.id])
    await send(third, null, [keptAgain.id])

    const together = await storage.breakdown({
      kind: 'trees',
      treeIds: [one, other],
    })

    expect(together?.attachments).toBe(pdf('shared').byteLength)
  })
})

/**
 * Root → R1 (session s1, writes a.txt) → P2 with three attachments → R2
 * (s1, writes b.txt) → P3 → R3 (forked session s2, writes c.txt).
 */
async function promptFixture() {
  const treeId = newTree()
  const kept = await paste('kept.txt', new TextEncoder().encode('kept'))
  const report = await paste('report.pdf', pdf('report'))
  const copy = await paste('copy.pdf', pdf('report'))
  const photo = await paste('photo.png', PNG, JPEG)

  const first = await send(treeId, null, [kept.id])
  aiWrites(first.replyId, 'a.txt', 'one')
  await finish(treeId, first.replyId)

  const second = await send(treeId, first.replyId, [
    report.id,
    copy.id,
    photo.id,
  ])

  aiWrites(second.replyId, 'b.txt', 'two')
  await finish(treeId, second.replyId)

  const third = await send(treeId, second.replyId)
  aiWrites(third.replyId, 'c.txt', 'three')
  await finish(treeId, third.replyId)

  keepSession('s1', 1000)
  keepSession('s2', 300)
  sessionOf(first.replyId, 's1')
  sessionOf(second.replyId, 's1')
  sessionOf(third.replyId, 's2')

  db.insert(schema.compactions)
    .values({provider: 'claude', sessionId: 's2', replyId: third.replyId})
    .run()

  return {treeId, first, second, third, kept, report, photo}
}

describe('the figure for deleting a Prompt', () => {
  it('leaves out a session a Reply above it also uses, and counts the files only its Snapshots hold', async () => {
    const {treeId, second} = await promptFixture()

    const measured = await storage.breakdown({
      kind: 'prompt',
      treeId,
      promptId: second.promptId,
    })

    expect(measured).toMatchObject({providerSessions: 300, largeFiles: 0})
    expect(measured?.fileHistory).toBeGreaterThan(0)
    expect(failures).toEqual([])
  })
  it('counts each large file only its Snapshots point to once, and none a Reply above it holds too', async () => {
    const treeId = newTree()
    const first = await send(treeId, null)
    aiWritesLarge(first.replyId, 'above.mp4', 'above-')
    await finish(treeId, first.replyId)
    const second = await send(treeId, first.replyId)
    aiWritesLarge(second.replyId, 'clip.mp4', 'clip-')
    aiWritesLarge(second.replyId, 'copy.mp4', 'clip-')
    await finish(treeId, second.replyId)
    const store = path.join(userData, 'tree-stores', `${treeId}.git`)
    const clip = largeHashAt(store, snapshotOf(second.replyId), 'clip.mp4')

    const measured = await storage.breakdown({
      kind: 'prompt',
      treeId,
      promptId: second.promptId,
    })

    expect(measured?.largeFiles).toBe(
      onDisk(path.join(largeFilesFolderOf(treeId), clip))
    )
    expect(failures).toEqual([])
  })
})

describe('cleanup after deleting a Prompt', () => {
  it('deletes its Snapshot refs and collects garbage, the sessions and attachments only it used with their files and the Tree’s links, and asks the host to delete those sessions', async () => {
    const {treeId, first, second, kept, report, photo} = await promptFixture()
    const sibling = await send(treeId, first.replyId)
    aiWrites(sibling.replyId, 'd.txt', 'four')
    await finish(treeId, sibling.replyId)
    const draft = await paste('draft.txt', new TextEncoder().encode('draft'))
    const store = path.join(userData, 'tree-stores', `${treeId}.git`)
    const packs = path.join(store, 'objects', 'pack')
    const keptSha = sha256Of(kept.id)
    const reportSha = sha256Of(report.id)
    const photoSha = sha256Of(photo.id)
    const draftSha = sha256Of(draft.id)

    expect(fs.readdirSync(path.join(linksDir, treeId)).toSorted()).toEqual(
      [keptSha, reportSha, photoSha].toSorted()
    )
    expect(fs.readdirSync(packs)).toEqual([])

    storage.deleting({kind: 'prompt', treeId, promptId: second.promptId}, () =>
      turns.deletePrompt(treeId, second.promptId)
    )
    await storage.settled()

    expect(
      git(store, ['for-each-ref', '--format=%(refname)', 'refs/uz/'])
        .trim()
        .split('\n')
    ).toEqual([
      `refs/uz/replies/${first.replyId}`,
      `refs/uz/replies/${sibling.replyId}`,
    ])
    expect(fs.readdirSync(packs).some(name => name.endsWith('.pack'))).toBe(
      true
    )
    expect(keptSessions()).toEqual(['s1'])
    expect(sessionDeletes()).toEqual([
      {
        type: 'session.delete',
        sessionIds: ['s2'],
        vendorProgram: VENDOR_PROGRAM,
      },
    ])
    expect(
      db
        .select({id: schema.attachments.id})
        .from(schema.attachments)
        .all()
        .map(({id}) => id)
        .toSorted()
    ).toEqual([kept.id, draft.id].toSorted())
    expect(fs.readdirSync(attachmentsDir).toSorted()).toEqual(
      [draftSha, keptSha, 'extractions', 'shrunk'].toSorted()
    )
    expect(fs.readdirSync(path.join(attachmentsDir, 'extractions'))).toEqual([])
    expect(fs.readdirSync(path.join(attachmentsDir, 'shrunk'))).toEqual([])
    expect(fs.readdirSync(path.join(linksDir, treeId))).toEqual([keptSha])
    expect(failures).toEqual([])
  })

  it('removes a large file only its Snapshots point to and counts only that one in its figure, and keeps one a remaining Snapshot, a named commit or a Working copy’s index points to', async () => {
    const treeId = newTree()
    const first = await send(treeId, null)
    aiWritesLarge(first.replyId, 'above.mp4', 'above-')
    await finish(treeId, first.replyId)
    const second = await send(treeId, first.replyId)

    for (const name of ['gone', 'named', 'edited', 'linked', 'indexed']) {
      aiWritesLarge(second.replyId, `${name}.mp4`, `${name}-`)
    }

    await finish(treeId, second.replyId)
    const sibling = await send(treeId, first.replyId)
    fs.rmSync(
      path.join(startOf(sibling.replyId)?.workingCopy ?? '', 'above.mp4')
    )
    await finish(treeId, sibling.replyId)
    const store = path.join(userData, 'tree-stores', `${treeId}.git`)
    const deleted = snapshotOf(second.replyId)

    function commitHolding(name: string) {
      const tree = git(
        store,
        ['mktree'],
        `100644 blob ${pointerAt(store, deleted, name)}\t${name}\n`
      ).trim()

      return git(store, ['commit-tree', tree, '-m', name]).trim()
    }

    db.update(schema.replies)
      .set({filesFrom: commitHolding('named.mp4')})
      .where(eq(schema.replies.id, first.replyId))
      .run()

    const siblingCopy = db
      .select({id: schema.workingCopies.id})
      .from(schema.workingCopies)
      .where(eq(schema.workingCopies.headReplyId, sibling.replyId))
      .get()

    db.update(schema.workingCopies)
      .set({
        handEdits: commitHolding('edited.mp4'),
        linkSnapshot: commitHolding('linked.mp4'),
      })
      .where(eq(schema.workingCopies.id, siblingCopy?.id ?? ''))
      .run()

    git(
      store,
      [
        'update-index',
        '--add',
        '--cacheinfo',
        `100644,${pointerAt(store, deleted, 'indexed.mp4')},indexed.mp4`,
      ],
      '',
      path.join(store, 'uz-indexes', siblingCopy?.id ?? '')
    )

    const gone = largeHashAt(store, deleted, 'gone.mp4')
    const named = largeHashAt(store, deleted, 'named.mp4')
    const edited = largeHashAt(store, deleted, 'edited.mp4')
    const linked = largeHashAt(store, deleted, 'linked.mp4')
    const indexed = largeHashAt(store, deleted, 'indexed.mp4')

    const above = largeHashAt(store, snapshotOf(first.replyId), 'above.mp4')

    expect(largeFilesIn(treeId)).toEqual(
      [above, gone, named, edited, linked, indexed].toSorted()
    )

    const measured = await storage.breakdown({
      kind: 'prompt',
      treeId,
      promptId: second.promptId,
    })

    expect(measured?.largeFiles).toBe(
      onDisk(path.join(largeFilesFolderOf(treeId), gone))
    )

    storage.deleting({kind: 'prompt', treeId, promptId: second.promptId}, () =>
      turns.deletePrompt(treeId, second.promptId)
    )
    await storage.settled()

    expect(largeFilesIn(treeId)).toEqual(
      [above, named, edited, linked, indexed].toSorted()
    )
    expect(failures).toEqual([])
  })

  it('removes its large files past a lock a Snapshot the app quit in left beside a Working copy’s index', async () => {
    const treeId = newTree()
    const first = await send(treeId, null)
    await finish(treeId, first.replyId)
    const second = await send(treeId, first.replyId)
    aiWritesLarge(second.replyId, 'clip.mp4', 'clip-')
    await finish(treeId, second.replyId)

    const indexes = path.join(
      userData,
      'tree-stores',
      `${treeId}.git`,
      'uz-indexes'
    )

    for (const id of fs.readdirSync(indexes)) {
      fs.writeFileSync(path.join(indexes, `${id}.lock`), '')
    }

    expect(largeFilesIn(treeId)).toHaveLength(1)

    storage.deleting({kind: 'prompt', treeId, promptId: second.promptId}, () =>
      turns.deletePrompt(treeId, second.promptId)
    )
    await storage.settled()

    expect(largeFilesIn(treeId)).toEqual([])
    expect(failures).toEqual([])
  })

  it('keeps a failed Prompt’s attachments, which its draft in the Input still holds', async () => {
    const treeId = newTree()
    const photo = await paste('photo.png', PNG)
    const failed = await send(treeId, null, [photo.id])

    turns.hostEvent('claude', {
      type: 'RUN_FINISHED',
      treeId,
      replyId: failed.replyId,
      status: 'failed',
      failure: {code: 'host-crashed', message: 'Claude stopped unexpectedly.'},
    })

    expect(
      await storage.breakdown({
        kind: 'prompt',
        treeId,
        promptId: failed.promptId,
      })
    ).toMatchObject({attachments: 0})

    storage.deleting({kind: 'prompt', treeId, promptId: failed.promptId}, () =>
      turns.deletePrompt(treeId, failed.promptId)
    )
    await storage.settled()

    expect(attachments.original(photo.id)).not.toBeNull()
    expect(fs.existsSync(attachments.original(photo.id)?.path ?? '')).toBe(true)
    expect(failures).toEqual([])
  })

  it('frees its Snapshots once they’re an hour old, which the first gc keeps', async () => {
    const {treeId, second} = await promptFixture()
    const store = path.join(userData, 'tree-stores', `${treeId}.git`)
    const commit = snapshotOf(second.replyId)
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'Date']})

    storage.deleting({kind: 'prompt', treeId, promptId: second.promptId}, () =>
      turns.deletePrompt(treeId, second.promptId)
    )
    await storage.settled()

    expect(hasObject(store, commit)).toBe(true)

    ageUnreachable(store)
    vi.advanceTimersByTime(60 * 60_000)
    await treeFiles.dropGoneSnapshots(treeId)

    expect(hasObject(store, commit)).toBe(false)
    expect(failures).toEqual([])
  })

  it('keeps a deleted Reply’s Snapshot while a remaining Reply counts its changes from it', async () => {
    const {treeId, first, second} = await promptFixture()
    const store = path.join(userData, 'tree-stores', `${treeId}.git`)

    const {snapshotCommit} =
      db
        .select({snapshotCommit: schema.replies.snapshotCommit})
        .from(schema.replies)
        .where(eq(schema.replies.id, second.replyId))
        .get() ?? {}

    db.update(schema.replies)
      .set({filesFrom: snapshotCommit})
      .where(eq(schema.replies.id, first.replyId))
      .run()

    storage.deleting({kind: 'prompt', treeId, promptId: second.promptId}, () =>
      turns.deletePrompt(treeId, second.promptId)
    )
    await storage.settled()

    expect(
      git(store, ['for-each-ref', '--format=%(refname)', 'refs/uz/replies/'])
    ).toContain(`refs/uz/replies/${second.replyId}`)
  })

  it('asks the host to delete a deleted Codex Reply’s Subagent session, keeps a remaining one’s, and never names a Claude Subagent', async () => {
    const {treeId, first, second, third} = await promptFixture()
    const above = await send(treeId, first.replyId, [], 'chatgpt')
    await finish(treeId, above.replyId, 'chatgpt')
    const below = await send(treeId, second.replyId, [], 'chatgpt')
    await finish(treeId, below.replyId, 'chatgpt')
    keepSession('kept-subagent', 50, 'chatgpt')
    keepSession('gone-subagent', 50, 'chatgpt')

    for (const [replyId, id] of [
      [above.replyId, 'kept-subagent'],
      [below.replyId, 'gone-subagent'],
      [third.replyId, 'claude-task'],
    ] as const) {
      db.update(schema.replies)
        .set({
          subagents: [
            {
              id,
              parentId: null,
              toolCallId: null,
              task: null,
              model: null,
              status: 'complete',
              tokens: null,
              result: null,
            },
          ],
        })
        .where(eq(schema.replies.id, replyId))
        .run()
    }

    storage.deleting({kind: 'prompt', treeId, promptId: second.promptId}, () =>
      turns.deletePrompt(treeId, second.promptId)
    )
    await storage.settled()

    expect(keptSessions()).toEqual(['kept-subagent', 's1'])
    expect(sessionDeletes()).toHaveLength(2)
    expect(sessionDeletes()).toEqual(
      expect.arrayContaining([
        {
          type: 'session.delete',
          sessionIds: ['s2'],
          vendorProgram: VENDOR_PROGRAM,
        },
        {
          type: 'session.delete',
          sessionIds: ['gone-subagent'],
          vendorProgram: VENDOR_PROGRAM,
        },
      ])
    )
  })

  it('leaves Provider session data while a Reply streams, and deletes it once none does', async () => {
    const treeId = newTree()
    const first = await send(treeId, null)
    await finish(treeId, first.replyId)
    const second = await send(treeId, first.replyId)
    await finish(treeId, second.replyId)
    keepSession('s2', 300)
    sessionOf(second.replyId, 's2')
    const streaming = await send(treeId, first.replyId)

    storage.deleting({kind: 'prompt', treeId, promptId: second.promptId}, () =>
      turns.deletePrompt(treeId, second.promptId)
    )
    await storage.settled()

    expect(keptSessions()).toEqual(['s2'])
    expect(sessionDeletes()).toEqual([])
    expect(retries).toHaveLength(1)

    await finish(treeId, streaming.replyId)
    retries[0]?.()
    await storage.settled()

    expect(keptSessions()).toEqual([])
    expect(sessionDeletes()).toEqual([
      {
        type: 'session.delete',
        sessionIds: ['s2'],
        vendorProgram: VENDOR_PROGRAM,
      },
    ])
  })
})

describe('cleanup after deleting a Tree', () => {
  it('removes its folders, its store and large files, and its attachment links, and leaves another Tree’s', async () => {
    const treeId = newTree()
    const other = newTree()
    const first = await send(treeId, null)
    aiWrites(first.replyId, 'a.txt', 'one')
    await finish(treeId, first.replyId)
    const second = await send(treeId, first.replyId)
    await finish(treeId, second.replyId)
    await send(treeId, first.replyId)
    await send(other, null)

    const store = path.join(userData, 'tree-stores', `${treeId}.git`)

    const largeFiles = path.join(
      userData,
      'tree-stores',
      `${treeId}.large-files`
    )

    fs.mkdirSync(largeFiles)
    fs.writeFileSync(path.join(largeFiles, 'a'.repeat(64)), 'large')

    const folders = [
      path.join(userData, 'trees', treeId),
      path.join(userData, 'working-copies', treeId),
      store,
      largeFiles,
      path.join(linksDir, treeId),
    ]

    expect(folders.filter(folder => fs.existsSync(folder))).toEqual(folders)

    storage.deleting({kind: 'trees', treeIds: [treeId]}, () => {
      turns.stopAll(treeId)
      treeFiles.treeDeleted(treeId)
      createTrees(db).delete(treeId)
    })
    await storage.settled()

    expect(folders.filter(folder => fs.existsSync(folder))).toEqual([])
    expect(fs.existsSync(path.join(userData, 'trees', other))).toBe(true)
    expect(fs.existsSync(path.join(linksDir, other))).toBe(true)
  })

  it('leaves the overview’s total without what it freed', async () => {
    const treeId = newTree()
    const first = await send(treeId, null)
    aiWrites(first.replyId, 'a.txt', 'one')
    await finish(treeId, first.replyId)
    const before = await storage.overview()
    const removing = Promise.withResolvers<void>()

    storage = newStorage({
      ...treeFiles,
      removeTree: async id => {
        await removing.promise
        await treeFiles.removeTree(id)
      },
    })
    storage.deleting({kind: 'trees', treeIds: [treeId]}, () => {
      turns.stopAll(treeId)
      treeFiles.treeDeleted(treeId)
      createTrees(db).delete(treeId)
    })
    const statfs = vi.spyOn(fs.promises, 'statfs')
    const overview = storage.overview()

    expect.soft(statfs).not.toHaveBeenCalled()

    removing.resolve()
    const after = await overview
    await storage.settled()

    expect(after.total).toBeLessThan(before.total)
    expect(after.total).toBe((await storage.overview()).total)
  })
})

describe('the sweep at launch', () => {
  it('removes the folders of a Tree with no row and attachments no Prompt carried before launch, and leaves one attached since', async () => {
    vi.useFakeTimers({toFake: ['Date']})
    vi.setSystemTime(new Date('2026-12-12T10:00:00.000Z'))
    const treeId = newTree()
    await send(treeId, null)
    const gone = randomUUIDv7()

    const leftovers = [
      path.join(userData, 'trees', gone),
      path.join(userData, 'working-copies', gone),
      path.join(userData, 'tree-stores', `${gone}.git`),
      path.join(linksDir, gone),
    ]

    for (const folder of leftovers) fs.mkdirSync(folder, {recursive: true})

    const old = await paste('old.txt', new TextEncoder().encode('old'))
    const oldFile = path.dirname(attachments.original(old.id)?.path ?? '')
    vi.setSystemTime(new Date('2026-12-12T10:00:01.000Z'))
    storage = newStorage()
    storage.sweepAfterLaunch()
    const draft = await paste('draft.txt', new TextEncoder().encode('draft'))
    vi.setSystemTime(new Date('2026-12-12T10:00:02.000Z'))

    expect(launches).toHaveLength(1)

    launches[0]?.()
    await storage.settled()

    expect(leftovers.filter(folder => fs.existsSync(folder))).toEqual([])
    expect(fs.existsSync(path.join(userData, 'trees', treeId))).toBe(true)
    expect(fs.existsSync(path.join(linksDir, treeId))).toBe(true)
    expect(fs.existsSync(oldFile)).toBe(false)
    expect(attachments.original(old.id)).toBeNull()
    expect(fs.existsSync(attachments.original(draft.id)?.path ?? '')).toBe(true)
  })

  it('frees the Snapshots below a deleted Prompt that a gc before the quit kept for being under an hour old', async () => {
    const {treeId, second} = await promptFixture()
    const store = path.join(userData, 'tree-stores', `${treeId}.git`)
    const commit = snapshotOf(second.replyId)
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'Date']})

    storage.deleting({kind: 'prompt', treeId, promptId: second.promptId}, () =>
      turns.deletePrompt(treeId, second.promptId)
    )
    await storage.settled()

    expect(hasObject(store, commit)).toBe(true)

    ageUnreachable(store)
    vi.setSystemTime(Date.now() + 60 * 60_000)
    storage = newStorage(newTreeFiles())
    storage.sweepAfterLaunch()
    launches.at(-1)?.()
    await storage.settled()

    expect(hasObject(store, commit)).toBe(false)
    expect(failures).toEqual([])
  })

  it('leaves alone a store no deletion owes a gc', async () => {
    const {treeId} = await promptFixture()
    const store = path.join(userData, 'tree-stores', `${treeId}.git`)
    const before = git(store, ['count-objects', '-v'])

    expect(before).toMatch(/^count: [1-9]/mu)

    storage = newStorage(newTreeFiles())
    storage.sweepAfterLaunch()
    launches.at(-1)?.()
    await storage.settled()

    expect(git(store, ['count-objects', '-v'])).toBe(before)
    expect(failures).toEqual([])
  })
})
