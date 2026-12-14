import type {Attachments} from '#modules/attachments/main'
import type {Database} from '#modules/database/main'
import type {TreeFiles} from '#modules/tree-files/main'
import type {Turns} from '#modules/turns/main'
import type {ArchivesDeps} from './main'
import type {HostCommand} from '@uz/contract/host'
import type {ProviderId} from '@uz/contract/providers'

import {createAttachments} from '#modules/attachments/main'
import {openDatabase, schema} from '#modules/database/main'
import {createSettings} from '#modules/settings/main'
import {createSystemPrompts} from '#modules/system-prompts/main'
import {createThemes} from '#modules/themes/main'
import {createTreeFiles} from '#modules/tree-files/main'
import {createTrees} from '#modules/trees/main'
import {createTurns} from '#modules/turns/main'
import {fromPartial} from '@total-typescript/shoehorn'
import {spaceNeededFor} from '@uz/contract/archives'
import {GIB, MIB} from '@uz/contract/sizes'
import {hearth} from '@uz/contract/theme'
import {DEFAULT_TREE_TOOLS} from '@uz/contract/tools'
import {eq} from 'drizzle-orm'
import {unzipSync} from 'fflate'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, describe, expect, inject, it, vi} from 'vitest'

import {
  ArchiveManifestSchema,
  ArchivedSessionLineSchema,
  ArchivedTreeSchema,
} from './format'
import {createArchives} from './main'

const migrationsFolder = path.resolve(import.meta.dirname, '../../../drizzle')

const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d,
])

const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10])

const PDF = new TextEncoder().encode('%PDF-1.4\nQuarterly numbers')

const LARGE = 100 * MIB

const CANT_READ_OWN_FILES =
  'Unimatrix Zero can’t read some of its own files, so it can’t make this Archive. Restart the app and try again, and if that doesn’t help, report the problem.'

let db: Database
let userData: string
let attachmentsDir: string
let saveTo: string
let picked: string | null
let free: number
let measured: string[]
let hostCommands: HostCommand[]
let snapshots: Promise<void>[]
let treeFiles: TreeFiles
let turns: Turns
let attachments: Attachments

beforeEach(() => {
  userData = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-archives-'))
  db = openDatabase({
    file: path.join(userData, 'data', 'unimatrix.sqlite'),
    migrationsFolder,
  })
  attachmentsDir = path.join(userData, 'attachments')
  saveTo = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-archive-saved-'))
  picked = path.join(saveTo, 'saved.uzarchive')
  free = 100 * GIB
  measured = []
  hostCommands = []
  snapshots = []

  attachments = createAttachments({
    db,
    dir: attachmentsDir,
    links: path.join(userData, 'tree-attachments'),
    droppedPath: () => null,
    extract: async () => ({
      type: 'read',
      format: 'pdf',
      text: 'Quarterly numbers',
      pageImages: [],
      imagesStopped: false,
    }),
  })

  treeFiles = createTreeFiles({
    db,
    userData,
    tempDir: path.join(userData, 'file-copies'),
    desktop: fromPartial({platform: process.platform}),
    publish: () => undefined,
    onFailure: error => {
      throw error
    },
    gitProgram: () => inject('gitProgram'),
    onWaitingForGit: () => undefined,
  })

  turns = createTurns({
    db,
    publish: () => undefined,
    hosts: {
      ready: () => true,
      send: (_provider, command) => {
        hostCommands.push(command)
      },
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
      store: attachmentsDir,
      links: path.join(userData, 'tree-attachments'),
    },
    now: () => new Date(),
    onTurnsChanged: () => undefined,
    onReplyFinished: finished =>
      snapshots.push(treeFiles.replyFinished(finished)),
    toolLibrariesFor: () => ({skills: [], skillRoots: [], mcpServers: []}),
  })
})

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
  vi.unstubAllEnvs()
  await Promise.all(snapshots)
  db.$client.close()
  removeWritable(userData)
  fs.rmSync(saveTo, {recursive: true, force: true})
})

function settings() {
  return createSettings(db)
}

function newArchives(overrides: Partial<ArchivesDeps> = {}) {
  return createArchives({
    db,
    trees: createTrees(db),
    userData,
    attachmentsDir,
    treeFiles,
    settings: settings(),
    systemPrompts: createSystemPrompts(db, settings()),
    themes: createThemes(db, {pickSaveFile: async () => null}),
    turns,
    desktop: {pickSaveFile: async () => picked},
    now: () => new Date('2026-12-14T04:30:00.000Z'),
    freeSpace: async folder => {
      measured.push(folder)

      return free
    },
    ...overrides,
  })
}

function newTree(title: string) {
  const trees = createTrees(db)
  const {id} = trees.create(new Date(), '', DEFAULT_TREE_TOOLS)
  trees.rename(id, title)
  attachments.makeTreeLinks([id])

  return id
}

function startOf(replyId: string) {
  const started = hostCommands.find(
    command =>
      command.type === 'reply.start' && command.request.replyId === replyId
  )

  return started?.type === 'reply.start' ? started.request : null
}

interface SendOptions {
  attachmentIds?: string[]
  parentReplyId?: string | null
  provider?: ProviderId
}

async function send(
  treeId: string,
  {
    attachmentIds = [],
    parentReplyId = null,
    provider = 'claude',
  }: SendOptions = {}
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

  return sent.reply.id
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

function keepSession(replyId: string, sessionId: string) {
  db.update(schema.replies)
    .set({sessionId})
    .where(eq(schema.replies.id, replyId))
    .run()

  db.insert(schema.sessionEntries)
    .values({
      provider: 'claude',
      projectKey: 'project',
      sessionId,
      subpath: '',
      position: 0,
      uuid: 'entry-1',
      entry: Buffer.from('{"type":"user"}'),
    })
    .run()
}

function keepCodexSession(replyId: string, sessionId: string) {
  db.update(schema.replies)
    .set({sessionId})
    .where(eq(schema.replies.id, replyId))
    .run()

  db.insert(schema.sessionFiles)
    .values({
      provider: 'chatgpt',
      projectKey: 'project',
      sessionId,
      path: 'rollout.jsonl',
      data: Buffer.from('{"type":"session_meta"}'),
    })
    .run()
}

function sessionLinesIn(bytes: Uint8Array | undefined) {
  return text(bytes)
    .trim()
    .split('\n')
    .map(line => ArchivedSessionLineSchema.parse(JSON.parse(line)))
}

function sha256(bytes: Uint8Array) {
  return createHash('sha256').update(bytes).digest('hex')
}

async function fixtureTree(title: string) {
  const treeId = newTree(title)

  const report = await attachments.add(
    {type: 'pasted', name: 'report.pdf', bytes: PDF},
    undefined
  )

  const renamed = await attachments.add(
    {type: 'pasted', name: 'renamed.pdf', bytes: PDF},
    undefined
  )

  const photo = await attachments.add(
    {type: 'pasted', name: 'photo.png', bytes: PNG},
    JPEG
  )

  const replyId = await send(treeId, {
    attachmentIds: [report.id, renamed.id, photo.id],
  })

  const folder = startOf(replyId)?.workingCopy ?? ''
  fs.writeFileSync(path.join(folder, 'notes.md'), 'Remember')
  fs.writeFileSync(path.join(folder, 'film.mp4'), 'film-')
  fs.truncateSync(path.join(folder, 'film.mp4'), LARGE)
  await finish(treeId, replyId)
  keepSession(replyId, `session-${title}`)

  db.insert(schema.compactions)
    .values({
      provider: 'claude',
      sessionId: `session-${title}`,
      boundaryId: 'boundary-1',
      replyId,
    })
    .run()

  db.insert(schema.treeOwnSkills)
    .values({
      treeId,
      path: '.agents/skills/review',
      name: 'review',
      namespace: null,
      on: false,
    })
    .run()

  return {treeId, replyId}
}

function readArchive(file: string) {
  return unzipSync(fs.readFileSync(file))
}

function text(bytes: Uint8Array | undefined) {
  return new TextDecoder().decode(bytes)
}

function bundleHeads(bundle: Uint8Array | undefined) {
  const file = path.join(saveTo, 'store.bundle')
  fs.writeFileSync(file, bundle ?? new Uint8Array())

  return execFileSync(inject('gitProgram'), ['bundle', 'list-heads', file], {
    encoding: 'utf8',
  })
}

describe('archiving one Tree', () => {
  it('holds exactly the documented pieces: the Tree’s document, its store as a bundle with its large files, each attachment once under every name with its shrunk copy, its session with its Compaction, and its own Skill switches, but no Extraction', async () => {
    const {treeId, replyId} = await fixtureTree('Budget')

    expect(await newArchives().save({kind: 'tree', treeId})).toEqual({
      saved: true,
    })

    const entries = readArchive(picked ?? '')

    const manifest = ArchiveManifestSchema.parse(
      JSON.parse(text(entries['manifest.json']))
    )

    const document = ArchivedTreeSchema.parse(
      JSON.parse(text(entries[`trees/${treeId}/tree.json`]))
    )

    const film = fs.readdirSync(
      path.join(userData, 'tree-stores', `${treeId}.large-files`)
    )

    expect(Object.keys(entries).toSorted()).toEqual(
      [
        'manifest.json',
        `trees/${treeId}/tree.json`,
        `trees/${treeId}/store.bundle`,
        `trees/${treeId}/large-files/${film[0]}`,
        `attachments/${sha256(PDF)}`,
        `attachments/${sha256(PNG)}`,
        `attachments/shrunk/${sha256(JPEG)}.jpg`,
        'sessions/claude/session-Budget.jsonl',
      ].toSorted()
    )

    expect(entries[`attachments/${sha256(PDF)}`]).toEqual(PDF)
    expect(entries[`attachments/shrunk/${sha256(JPEG)}.jpg`]).toEqual(JPEG)

    expect(
      document.attachments.map(({sha256: hash, name, shrunk}) => ({
        hash,
        name,
        shrunk: shrunk?.sha256 ?? null,
      }))
    ).toEqual([
      {hash: sha256(PDF), name: 'report.pdf', shrunk: null},
      {hash: sha256(PDF), name: 'renamed.pdf', shrunk: null},
      {hash: sha256(PNG), name: 'photo.png', shrunk: sha256(JPEG)},
    ])

    expect(document).toMatchObject({
      title: 'Budget',
      replies: [{id: replyId, sessionId: 'session-Budget'}],
      sessions: [{provider: 'claude', sessionId: 'session-Budget'}],
      compactions: [
        {
          provider: 'claude',
          sessionId: 'session-Budget',
          boundaryId: 'boundary-1',
          replyId,
        },
      ],
      ownSkills: [
        {
          path: '.agents/skills/review',
          name: 'review',
          namespace: null,
          on: false,
        },
      ],
    })
    expect(document.prompts[0]?.attachmentIds).toEqual(
      document.attachments.map(({id}) => id)
    )

    expect(bundleHeads(entries[`trees/${treeId}/store.bundle`])).toContain(
      `refs/uz/replies/${replyId}`
    )

    expect(
      text(entries['sessions/claude/session-Budget.jsonl'])
        .trim()
        .split('\n')
        .map(line => ArchivedSessionLineSchema.parse(JSON.parse(line)))
    ).toEqual([
      {
        kind: 'entry',
        projectKey: 'project',
        subpath: '',
        position: 0,
        uuid: 'entry-1',
        data: Buffer.from('{"type":"user"}').toString('base64'),
      },
    ])

    expect(manifest).toMatchObject({
      id: 'unimatrix-zero-archive',
      version: 2,
      kind: 'tree',
      dataFolder: userData,
      trees: [{id: treeId, title: 'Budget'}],
    })
    expect(
      manifest.files.toSorted((one, other) =>
        one.path.localeCompare(other.path)
      )
    ).toEqual(
      Object.entries(entries)
        .filter(([name]) => name !== 'manifest.json')
        .map(([name, bytes]) => ({
          path: name,
          size: bytes.length,
          sha256: sha256(bytes),
        }))
        .toSorted((one, other) => one.path.localeCompare(other.path))
    )
  })

  it('holds the large file of a Snapshot taken after its size was checked', async () => {
    const {treeId, replyId: first} = await fixtureTree('Budget')

    const archives = newArchives({
      freeSpace: async () => {
        const replyId = await send(treeId, {parentReplyId: first})
        const folder = startOf(replyId)?.workingCopy ?? ''
        fs.writeFileSync(path.join(folder, 'clip.mp4'), 'clip-')
        fs.truncateSync(path.join(folder, 'clip.mp4'), LARGE)
        await finish(treeId, replyId)

        return free
      },
    })

    expect(await archives.save({kind: 'tree', treeId})).toEqual({saved: true})

    const stored = fs.readdirSync(
      path.join(userData, 'tree-stores', `${treeId}.large-files`)
    )

    expect(stored).toHaveLength(2)
    expect(
      Object.keys(readArchive(picked ?? ''))
        .filter(name => name.includes('/large-files/'))
        .toSorted()
    ).toEqual(
      stored.map(hash => `trees/${treeId}/large-files/${hash}`).toSorted()
    )
  })

  it('lists what it would hold with sizes, a total, the space its bundles add, and the free space on the app’s data disk', async () => {
    const {treeId} = await fixtureTree('Budget')

    const contents = await newArchives().contents({kind: 'tree', treeId})
    const session = Buffer.from('{"type":"user"}').toString('base64').length

    if (!contents) throw new Error('The Tree is gone')

    expect(contents).toMatchObject({
      name: 'Budget.uzarchive',
      trees: 1,
      parts: {
        attachments: PDF.length + PNG.length + JPEG.length,
        providerSessions: session,
        appData: null,
      },
      free: 100 * GIB,
    })
    expect(measured).toEqual([userData])
    expect(contents.parts.treeFiles).toBeGreaterThan(LARGE)
    expect(contents.parts.turns).toBeGreaterThan(0)
    expect(contents.total).toBe(
      PDF.length +
        PNG.length +
        JPEG.length +
        session +
        contents.parts.turns +
        contents.parts.treeFiles
    )
    expect(contents.needed - contents.total).toBeGreaterThan(0)
    expect(contents.needed - contents.total).toBeLessThan(LARGE)
  })

  it('counts an attachment gone from disk and still saves the rest', async () => {
    const {treeId} = await fixtureTree('Budget')
    fs.rmSync(path.join(attachmentsDir, sha256(PNG)), {recursive: true})

    const contents = await newArchives().contents({kind: 'tree', treeId})

    expect(contents?.missingAttachments).toBe(1)
    expect(await newArchives().save({kind: 'tree', treeId})).toEqual({
      saved: true,
    })

    const attached = Object.keys(readArchive(picked ?? '')).filter(name =>
      name.startsWith('attachments/')
    )

    expect(attached.toSorted()).toEqual(
      [
        `attachments/${sha256(PDF)}`,
        `attachments/shrunk/${sha256(JPEG)}.jpg`,
      ].toSorted()
    )
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'says the app can’t read its own files, and writes nothing, when an attachment can’t be read for a reason other than being gone',
    async () => {
      const {treeId} = await fixtureTree('Budget')
      const locked = path.join(attachmentsDir, sha256(PNG))
      fs.chmodSync(locked, 0o000)

      try {
        await expect(
          newArchives().contents({kind: 'tree', treeId})
        ).rejects.toMatchObject({
          message: CANT_READ_OWN_FILES,
          cause: {code: 'EACCES'},
        })
        await expect(
          newArchives().save({kind: 'tree', treeId})
        ).rejects.toThrow(CANT_READ_OWN_FILES)
      } finally {
        fs.chmodSync(locked, 0o755)
      }

      expect(fs.readdirSync(saveTo)).toEqual([])
    }
  )

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'says the app can’t read its own files, not where it saves, and writes nothing, when an attachment it found can’t be opened',
    async () => {
      const {treeId} = await fixtureTree('Budget')
      const locked = path.join(attachmentsDir, sha256(PNG), 'photo.png')
      fs.chmodSync(locked, 0o000)

      await expect(
        newArchives().save({kind: 'tree', treeId})
      ).rejects.toMatchObject({
        message: CANT_READ_OWN_FILES,
        cause: {code: 'EACCES'},
      })
      expect(fs.readdirSync(saveTo)).toEqual([])
    }
  )

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'says it isn’t allowed to save to a folder it can’t write to',
    async () => {
      const {treeId} = await fixtureTree('Budget')
      fs.chmodSync(saveTo, 0o555)

      try {
        await expect(
          newArchives().save({kind: 'tree', treeId})
        ).rejects.toThrow(
          'The app isn’t allowed to save there. Pick another place to save it.'
        )
      } finally {
        fs.chmodSync(saveTo, 0o755)
      }

      expect(fs.readdirSync(saveTo)).toEqual([])
    }
  )

  it('writes nothing to a disk without room for it and its bundles plus 1 GiB, and says so', async () => {
    const {treeId} = await fixtureTree('Budget')
    free = 1 * GIB

    await expect(newArchives().save({kind: 'tree', treeId})).rejects.toThrow(
      'Not enough space there: saving the Archive needs 1.1 GiB free, with 1 GiB to spare, and only 1 GiB is free. Save it to another drive, or free up space.'
    )
    expect(measured).toEqual([path.dirname(picked ?? '')])

    const contents = await newArchives().contents({kind: 'tree', treeId})
    free = spaceNeededFor(contents?.total ?? 0)

    await expect(newArchives().save({kind: 'tree', treeId})).rejects.toThrow(
      'Not enough space there'
    )
    expect(fs.readdirSync(saveTo)).toEqual([])
  })

  it('writes nothing while a Reply in that Tree is streaming, and says to wait, but archives another Tree', async () => {
    const treeId = newTree('Budget')
    const other = newTree('Lisbon')
    const replyId = await send(treeId)

    await expect(newArchives().save({kind: 'tree', treeId})).rejects.toThrow(
      'Wait for the Reply to finish, then archive.'
    )
    expect(fs.readdirSync(saveTo)).toEqual([])

    expect(await newArchives().save({kind: 'tree', treeId: other})).toEqual({
      saved: true,
    })
    await finish(treeId, replyId)
  })

  it('writes nothing when the save is canceled', async () => {
    const treeId = newTree('Budget')
    picked = null

    expect(await newArchives().save({kind: 'tree', treeId})).toEqual({
      saved: false,
    })
    expect(fs.readdirSync(saveTo)).toEqual([])
  })
})

describe('archiving everything', () => {
  it('holds every Tree, each with only its own sessions, plus Settings, the user’s own System prompts and Themes, and never a sign-in or an MCP token', async () => {
    const first = await fixtureTree('Budget')
    const second = newTree('Empty')
    settings().update({fontSize: 20})
    createSystemPrompts(db, settings()).create(
      {name: 'Terse', text: 'Answer briefly.'},
      new Date()
    )
    createThemes(db, {pickSaveFile: async () => null}).import(
      {...hearth, name: 'Dusk'},
      new Date()
    )
    db.insert(schema.providers)
      .values({
        provider: 'claude',
        email: 'someone@example.com',
        plan: 'max',
        connectedAt: new Date(),
      })
      .run()
    db.insert(schema.mcpServers)
      .values({
        serverId: 'tracker',
        name: 'Tracker',
        transport: {type: 'http', url: 'https://x', token: 'secret-token'},
      })
      .run()

    expect(await newArchives().save({kind: 'everything'})).toEqual({
      saved: true,
    })

    const entries = readArchive(picked ?? '')
    const everything = Object.values(entries).map(text).join('\n')

    expect(
      Object.keys(entries)
        .filter(name => name.endsWith('tree.json'))
        .toSorted()
    ).toEqual(
      [
        `trees/${first.treeId}/tree.json`,
        `trees/${second}/tree.json`,
      ].toSorted()
    )
    expect(
      ArchivedTreeSchema.parse(
        JSON.parse(text(entries[`trees/${second}/tree.json`]))
      ).sessions
    ).toEqual([])
    expect(JSON.parse(text(entries['settings.json']))).toMatchObject({
      fontSize: 20,
    })
    expect(JSON.parse(text(entries['system-prompt-library.json']))).toEqual([
      expect.objectContaining({name: 'Terse', text: 'Answer briefly.'}),
    ])
    expect(JSON.parse(text(entries['themes.json']))).toEqual([
      expect.objectContaining({theme: expect.objectContaining({name: 'Dusk'})}),
    ])
    expect(everything).not.toContain('someone@example.com')
    expect(everything).not.toContain('secret-token')
    expect(
      ArchiveManifestSchema.parse(JSON.parse(text(entries['manifest.json'])))
        .kind
    ).toBe('everything')
  })

  it('writes nothing while a Reply in any Tree is streaming', async () => {
    newTree('Budget')
    const treeId = newTree('Lisbon')
    const replyId = await send(treeId)

    await expect(newArchives().save({kind: 'everything'})).rejects.toThrow(
      'Wait for the Reply to finish, then archive.'
    )
    expect(fs.readdirSync(saveTo)).toEqual([])
    await finish(treeId, replyId)
  })

  it('names the file by the day and counts the app’s data', async () => {
    vi.stubEnv('TZ', 'America/New_York')
    const contents = await newArchives().contents({kind: 'everything'})

    expect(contents?.name).toBe('Unimatrix Zero 2026-12-13.uzarchive')
    expect(contents?.parts.appData).toBeGreaterThan(0)
  })
})

describe('saving while the app keeps writing', () => {
  it('holds each session as it was when the save began, without a Claude entry or a Codex file written while it saves', async () => {
    const treeId = newTree('Budget')
    const claude = await send(treeId)
    await finish(treeId, claude)
    keepSession(claude, 'session-claude')

    const codex = await send(treeId, {
      parentReplyId: claude,
      provider: 'chatgpt',
    })

    await finish(treeId, codex, 'chatgpt')
    keepCodexSession(codex, 'session-codex')

    const archives = newArchives({
      desktop: {
        pickSaveFile: async () => {
          db.insert(schema.sessionEntries)
            .values({
              provider: 'claude',
              projectKey: 'project',
              sessionId: 'session-claude',
              subpath: '',
              position: 1,
              uuid: 'entry-2',
              entry: Buffer.from('{"type":"assistant"}'),
            })
            .run()

          db.update(schema.sessionFiles)
            .set({data: Buffer.from('{"type":"turn_context"}')})
            .where(eq(schema.sessionFiles.sessionId, 'session-codex'))
            .run()

          return picked
        },
      },
    })

    expect(await archives.save({kind: 'tree', treeId})).toEqual({saved: true})

    const entries = readArchive(picked ?? '')

    expect(
      sessionLinesIn(entries['sessions/claude/session-claude.jsonl'])
    ).toEqual([
      {
        kind: 'entry',
        projectKey: 'project',
        subpath: '',
        position: 0,
        uuid: 'entry-1',
        data: Buffer.from('{"type":"user"}').toString('base64'),
      },
    ])
    expect(
      sessionLinesIn(entries['sessions/chatgpt/session-codex.jsonl'])
    ).toEqual([
      {
        kind: 'file',
        projectKey: 'project',
        path: 'rollout.jsonl',
        data: Buffer.from('{"type":"session_meta"}').toString('base64'),
      },
    ])
  })

  it('closes its read connection when a save fails partway', async () => {
    const {treeId} = await fixtureTree('Budget')

    const archives = newArchives({
      freeSpace: async () => {
        fs.rmSync(path.join(attachmentsDir, sha256(PDF)), {recursive: true})

        return free
      },
    })

    await expect(archives.save({kind: 'tree', treeId})).rejects.toThrow(
      CANT_READ_OWN_FILES
    )

    db.update(schema.trees)
      .set({title: 'Budget 2'})
      .where(eq(schema.trees.id, treeId))
      .run()

    // A reader still open keeps this write's frames, so the log can't be emptied.
    expect(
      db.$client.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get()
    ).toMatchObject({busy: 0})
  })

  it('closes its read connection once it has sized an Archive', async () => {
    const {treeId} = await fixtureTree('Budget')

    await newArchives().contents({kind: 'tree', treeId})

    db.update(schema.trees)
      .set({title: 'Budget 2'})
      .where(eq(schema.trees.id, treeId))
      .run()

    // A reader still open keeps this write's frames, so the log can't be emptied.
    expect(
      db.$client.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get()
    ).toMatchObject({busy: 0})
  })
})
