import type {ArchiveComputer} from '#modules/test-archives/main'
import type {ArchiveManifest} from './format'

import {schema} from '#modules/database/main'
import {
  archiveComputer,
  JPEG,
  PDF,
  PNG,
  removeWritable,
} from '#modules/test-archives/main'
import {GIB, MIB} from '@uz/contract/sizes'
import {hearth} from '@uz/contract/theme'
import {asc, eq} from 'drizzle-orm'
import {unzipSync, zipSync} from 'fflate'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, describe, expect, inject, it, vi} from 'vitest'

import {ArchiveManifestSchema} from './format'

const NOT_AN_ARCHIVE =
  'This file isn’t an Archive Unimatrix Zero can restore. It may be damaged, or it may not be an Archive. Pick a .uzarchive file the app saved.'

const TOO_NEW =
  'This archive needs a newer version of the app. Update Unimatrix Zero, then restore it again.'

const LARGE = 100 * MIB

const NO_PERMISSION_CHOICES = {
  keepOwnModes: [],
  keepGrants: [],
  switchToGlobal: [],
}

function git(args: string[], cwd?: string) {
  return execFileSync(inject('gitProgram'), args, {encoding: 'utf8', cwd})
}

function storeOf(computer: ArchiveComputer, treeId: string) {
  return path.join(computer.userData, 'tree-stores', `${treeId}.git`)
}

function shown(computer: ArchiveComputer, treeId: string, ref: string) {
  return git([`--git-dir=${storeOf(computer, treeId)}`, 'show', ref])
}

async function budgetTree(computer: ArchiveComputer) {
  const treeId = computer.newTree('Budget')
  const {attachments} = computer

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

  const replyId = await computer.send(treeId, {
    attachmentIds: [report.id, renamed.id, photo.id],
  })

  const folder = computer.startOf(replyId)?.workingCopy ?? ''
  fs.writeFileSync(path.join(folder, 'notes.md'), 'Remember')
  fs.writeFileSync(path.join(folder, 'film.mp4'), 'film-')
  fs.truncateSync(path.join(folder, 'film.mp4'), LARGE)
  await computer.finish(treeId, replyId)
  computer.keepSession(replyId, 'session-budget', 'archived')

  computer.db
    .insert(schema.compactions)
    .values({
      provider: 'claude',
      sessionId: 'session-budget',
      boundaryId: 'boundary-1',
      replyId,
    })
    .run()

  computer.db
    .insert(schema.treeOwnSkills)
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

async function plainTree(computer: ArchiveComputer, title: string) {
  const treeId = computer.newTree(title)
  const replyId = await computer.send(treeId)
  const folder = computer.startOf(replyId)?.workingCopy ?? ''
  fs.writeFileSync(path.join(folder, 'notes.md'), title)
  await computer.finish(treeId, replyId)

  return {treeId, replyId}
}

async function photoTree(computer: ArchiveComputer) {
  const treeId = computer.newTree('Photo')

  const photo = await computer.attachments.add(
    {type: 'pasted', name: 'photo.png', bytes: PNG},
    JPEG
  )

  const replyId = await computer.send(treeId, {attachmentIds: [photo.id]})
  await computer.finish(treeId, replyId)

  return {treeId, replyId}
}

function turnsOf(computer: ArchiveComputer, treeId: string) {
  const {db} = computer

  return {
    prompts: db
      .select({id: schema.prompts.id, text: schema.prompts.text})
      .from(schema.prompts)
      .where(eq(schema.prompts.treeId, treeId))
      .orderBy(asc(schema.prompts.id))
      .all(),
    replies: db
      .select({id: schema.replies.id, sessionId: schema.replies.sessionId})
      .from(schema.replies)
      .where(eq(schema.replies.treeId, treeId))
      .orderBy(asc(schema.replies.id))
      .all(),
  }
}

function sessionRows(computer: ArchiveComputer) {
  return computer.db
    .select({
      sessionId: schema.sessionEntries.sessionId,
      entry: schema.sessionEntries.entry,
    })
    .from(schema.sessionEntries)
    .all()
    .map(({sessionId, entry}) => ({sessionId, entry: entry.toString()}))
}

async function previewOf(computer: ArchiveComputer, file: string) {
  return computer.restoring().open(computer.drop(file))
}

async function restoreAll(
  computer: ArchiveComputer,
  file: string,
  useArchived: string[] = []
) {
  const restore = computer.restoring()
  const {archiveId} = await restore.open(computer.drop(file))

  return restore.restore({
    archiveId,
    useArchived,
    useSettings: false,
    ...NO_PERMISSION_CHOICES,
  })
}

function sha256(bytes: Uint8Array) {
  return createHash('sha256').update(bytes).digest('hex')
}

type WrittenManifest = Omit<ArchiveManifest, 'dataFolder'> & {
  dataFolder?: string | null
  added?: string
}

function rewritten(
  file: string,
  change: (entries: Record<string, Uint8Array>) => void,
  manifestChange: (manifest: WrittenManifest) => void = () => undefined
) {
  const entries = unzipSync(fs.readFileSync(file))
  change(entries)

  const manifest = ArchiveManifestSchema.parse(
    JSON.parse(new TextDecoder().decode(entries['manifest.json']))
  )

  const raw: WrittenManifest = {
    ...manifest,
    files: Object.entries(entries)
      .filter(([name]) => name !== 'manifest.json')
      .map(([name, bytes]) => ({
        path: name,
        size: bytes.length,
        sha256: sha256(bytes),
      })),
  }

  manifestChange(raw)
  entries['manifest.json'] = new TextEncoder().encode(JSON.stringify(raw))

  const target = path.join(
    path.dirname(file),
    `rewritten-${Date.now()}.uzarchive`
  )

  fs.writeFileSync(target, zipSync(entries))

  return target
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('restoring a Tree', () => {
  it('brings a deleted Tree back under its own ids: its Turns, each attachment under every name with its shrunk copy, its Snapshots and large files, its exact session and Compaction, its own Skill switches, and an Extraction read again', async () => {
    const computer = archiveComputer()
    const {treeId, replyId} = await budgetTree(computer)
    const before = turnsOf(computer, treeId)
    const file = await computer.archive({kind: 'tree', treeId})
    await computer.deleteTree(treeId)

    expect(await previewOf(computer, file)).toMatchObject({
      added: [{treeId, title: 'Budget', turns: 2}],
      different: [],
      same: [],
      hasSettings: false,
    })

    expect(await restoreAll(computer, file)).toEqual({restored: 1})

    expect(turnsOf(computer, treeId)).toEqual(before)
    expect(computer.events).toContainEqual(
      expect.objectContaining({
        type: 'TREE_CREATED',
        tree: expect.objectContaining({id: treeId}),
      })
    )

    const {attachmentsDir} = computer
    const pdfHash = sha256(PDF)

    for (const name of ['report.pdf', 'renamed.pdf']) {
      expect(fs.readFileSync(path.join(attachmentsDir, pdfHash, name))).toEqual(
        Buffer.from(PDF)
      )
    }

    expect(
      fs.readFileSync(
        path.join(attachmentsDir, 'shrunk', `${sha256(JPEG)}.jpg`)
      )
    ).toEqual(Buffer.from(JPEG))

    expect(shown(computer, treeId, `refs/uz/replies/${replyId}:notes.md`)).toBe(
      'Remember'
    )
    expect(
      fs.readdirSync(
        path.join(computer.userData, 'tree-stores', `${treeId}.large-files`)
      )
    ).toHaveLength(1)

    expect(sessionRows(computer)).toEqual([
      {sessionId: 'session-budget', entry: 'archived'},
    ])

    const {db} = computer

    expect(db.select().from(schema.compactions).all()).toMatchObject([
      {sessionId: 'session-budget', replyId},
    ])
    expect(db.select().from(schema.treeOwnSkills).all()).toMatchObject([
      {treeId, path: '.agents/skills/review', on: false},
    ])

    await expect
      .poll(() =>
        db
          .select({extraction: schema.attachments.extraction})
          .from(schema.attachments)
          .where(eq(schema.attachments.name, 'report.pdf'))
          .get()
      )
      .toMatchObject({extraction: {status: 'read'}})

    expect(
      db
        .select({filled: schema.workingCopies.filled})
        .from(schema.workingCopies)
        .all()
    ).toEqual([{filled: false}])
  })

  it('on another computer, leaves the session out to be rebuilt from the Thread, and a Tree that worked in a Linked folder works in its own folder', async () => {
    const mine = archiveComputer()
    const {treeId, replyId} = await budgetTree(mine)
    const linked = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-linked-'))

    mine.db
      .update(schema.trees)
      .set({linkedFolder: linked, syncFolder: true})
      .where(eq(schema.trees.id, treeId))
      .run()
    mine.db
      .update(schema.workingCopies)
      .set({linked: true, folder: linked})
      .where(eq(schema.workingCopies.treeId, treeId))
      .run()

    const file = await mine.archive({kind: 'tree', treeId})
    const other = archiveComputer()

    expect(await restoreAll(other, file)).toEqual({restored: 1})

    expect(turnsOf(other, treeId).replies).toEqual([
      {id: replyId, sessionId: 'session-budget'},
    ])
    expect(sessionRows(other)).toEqual([])
    expect(
      other.db
        .select({linkedFolder: schema.trees.linkedFolder})
        .from(schema.trees)
        .get()
    ).toEqual({linkedFolder: null})
    expect(other.db.select().from(schema.workingCopies).all()).toMatchObject([
      {
        linked: false,
        filled: false,
        headReplyId: replyId,
        folder: expect.stringMatching(
          new RegExp(`^working-copies/${treeId}/[\\da-f]{8}$`, 'u')
        ),
      },
    ])
    fs.rmSync(linked, {recursive: true, force: true})
  })
})

describe('the preview', () => {
  it('sorts each archived Tree into Will be added, Different from yours with the Turns each choice discards, or Already here', async () => {
    const computer = archiveComputer()
    const same = await plainTree(computer, 'Same')
    const changed = await plainTree(computer, 'Changed')
    const gone = await plainTree(computer, 'Gone')
    const file = await computer.archive({kind: 'everything'})

    const below = await computer.send(changed.treeId, {
      parentReplyId: changed.replyId,
    })

    await computer.finish(changed.treeId, below)
    await computer.deleteTree(gone.treeId)

    expect(await previewOf(computer, file)).toMatchObject({
      name: path.basename(file),
      added: [{treeId: gone.treeId, title: 'Gone', turns: 2}],
      different: [
        {
          treeId: changed.treeId,
          title: 'Changed',
          archivedOnly: 0,
          localOnly: 2,
        },
      ],
      same: [{treeId: same.treeId, title: 'Same', turns: 2}],
      hasSettings: true,
    })
  })

  it('says how much space the Restore needs and how much is free', async () => {
    const computer = archiveComputer()
    const {treeId} = await plainTree(computer, 'Small')
    const file = await computer.archive({kind: 'tree', treeId})
    await computer.deleteTree(treeId)

    const preview = await computer
      .restoring({freeSpace: async () => 3 * GIB})
      .open(computer.drop(file))

    const entries = unzipSync(fs.readFileSync(file))

    const {files} = ArchiveManifestSchema.parse(
      JSON.parse(new TextDecoder().decode(entries['manifest.json']))
    )

    const unzipped = files.reduce((sum, {size}) => sum + size, 0)
    const bundle = entries[`trees/${treeId}/store.bundle`]?.length ?? 0

    expect(preview.free).toBe(3 * GIB)
    expect(bundle).toBeGreaterThan(0)
    expect(preview.needed).toBe(unzipped + bundle)
  })

  it('counts only the Trees a Restore can write: not one Already here, nor, when it writes, one kept as yours', async () => {
    const computer = archiveComputer()
    const big = await budgetTree(computer)
    const small = await plainTree(computer, 'Small')
    const file = await computer.archive({kind: 'everything'})
    await computer.deleteTree(small.treeId)

    const entries = unzipSync(fs.readFileSync(file))

    function sizeOf(names: string[]) {
      return names.reduce((sum, name) => sum + (entries[name]?.length ?? 0), 0)
    }

    const smallFiles = Object.keys(entries).filter(name =>
      name.startsWith(`trees/${small.treeId}/`)
    )

    const settingsFiles = [
      'settings.json',
      'system-prompt-library.json',
      'themes.json',
    ]

    const preview = await previewOf(computer, file)

    expect(preview.same).toMatchObject([{treeId: big.treeId}])
    expect(preview.needed).toBe(
      sizeOf([
        ...smallFiles,
        `trees/${small.treeId}/store.bundle`,
        ...settingsFiles,
      ])
    )

    const below = await computer.send(big.treeId, {
      parentReplyId: big.replyId,
    })

    await computer.finish(big.treeId, below)

    const restore = computer.restoring({
      freeSpace: async () => GIB + LARGE / 2,
    })

    const {archiveId} = await restore.open(computer.drop(file))

    expect(
      await restore.restore({
        archiveId,
        useArchived: [],
        useSettings: false,
        ...NO_PERMISSION_CHOICES,
      })
    ).toEqual({restored: 1})
    expect(computer.trees.get(small.treeId)).not.toBeNull()
  })
})

describe('Also use the Settings from this archive', () => {
  it('puts back the Settings with the System prompts and Themes they name, adding only those this computer lacks', async () => {
    const mine = archiveComputer()

    const terse = mine.systemPrompts.create(
      {name: 'Terse', text: 'Answer briefly.'},
      new Date()
    )

    const {entry: dusk} = mine.themes.import(
      {...hearth, name: 'Dusk'},
      new Date()
    )

    mine.settings.update({
      fontSize: 20,
      themeId: dusk.id,
      defaultSystemPromptId: terse.id,
    })
    const file = await mine.archive({kind: 'everything'})
    const other = archiveComputer()
    const restore = other.restoring()
    const {archiveId} = await restore.open(other.drop(file))

    await restore.restore({
      archiveId,
      useArchived: [],
      useSettings: false,
      ...NO_PERMISSION_CHOICES,
    })
    expect(other.settings.read().fontSize).not.toBe(20)

    expect(
      await restore.restore({
        archiveId,
        useArchived: [],
        useSettings: true,
        ...NO_PERMISSION_CHOICES,
      })
    ).toEqual({restored: 0})
    expect(other.settings.read()).toMatchObject({
      fontSize: 20,
      themeId: dusk.id,
      defaultSystemPromptId: terse.id,
    })
    expect(other.themes.list()).toContainEqual(dusk)
    expect(other.systemPrompts.list().entries).toContainEqual(terse)
    expect(other.events.map(({type}) => type)).toEqual(
      expect.arrayContaining([
        'SETTINGS_CHANGED',
        'SYSTEM_PROMPTS_CHANGED',
        'THEMES_CHANGED',
      ])
    )
  })
})

describe('a Tree that differs from yours', () => {
  it('with Use archived, deletes the Turns only you have and puts the archived session in place of yours; with Keep mine, changes nothing', async () => {
    const computer = archiveComputer()
    const {treeId, replyId} = await plainTree(computer, 'Plan')
    computer.keepSession(replyId, 'session-plan', 'archived')
    const file = await computer.archive({kind: 'tree', treeId})
    const archived = turnsOf(computer, treeId)

    const below = await computer.send(treeId, {parentReplyId: replyId})
    await computer.finish(treeId, below)
    computer.db
      .update(schema.sessionEntries)
      .set({entry: Buffer.from('mine')})
      .run()
    const mine = turnsOf(computer, treeId)

    expect(await restoreAll(computer, file)).toEqual({restored: 0})
    expect(turnsOf(computer, treeId)).toEqual(mine)

    expect(await restoreAll(computer, file, [treeId])).toEqual({restored: 1})
    expect(turnsOf(computer, treeId)).toEqual(archived)
    expect(sessionRows(computer)).toEqual([
      {sessionId: 'session-plan', entry: 'archived'},
    ])
    expect(computer.forgotten).toEqual([
      {provider: 'claude', sessionId: 'session-plan'},
    ])
    expect(computer.events).toContainEqual(
      expect.objectContaining({type: 'TREE_CHANGED'})
    )
  })

  it('with Use archived, writes nothing while a Reply in that Tree is streaming, even one that starts while the stores are staged, and says to wait', async () => {
    const computer = archiveComputer()
    const {treeId, replyId} = await plainTree(computer, 'Busy')
    const file = await computer.archive({kind: 'tree', treeId})

    await computer.send(treeId, {parentReplyId: replyId})
    const mine = turnsOf(computer, treeId)

    let checks = 0

    const startsWhileStaging = computer.restoring({
      turns: {
        streaming: () => (checks++ === 0 ? [] : computer.turns.streaming()),
      },
    })

    for (const restore of [computer.restoring(), startsWhileStaging]) {
      const {archiveId} = await restore.open(computer.drop(file))

      await expect(
        restore.restore({
          archiveId,
          useArchived: [treeId],
          useSettings: false,
          ...NO_PERMISSION_CHOICES,
        })
      ).rejects.toThrow('Wait for the Reply to finish, then restore.')
      expect(turnsOf(computer, treeId)).toEqual(mine)
    }
  })

  it('keeps the Linked folder when its Thread is in the Archive, its next Prompt counting the folder’s changes as a User edit, and otherwise stops working in it and leaves its files alone, the preview saying which', async () => {
    const computer = archiveComputer()
    const {treeId, replyId} = await plainTree(computer, 'Site')
    const file = await computer.archive({kind: 'tree', treeId})
    const linked = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-linked-'))
    fs.writeFileSync(path.join(linked, 'index.html'), 'mine')

    function link(headReplyId: string) {
      computer.db
        .update(schema.trees)
        .set({linkedFolder: linked})
        .where(eq(schema.trees.id, treeId))
        .run()
      computer.db
        .update(schema.workingCopies)
        .set({linked: true, folder: linked, headReplyId})
        .where(eq(schema.workingCopies.treeId, treeId))
        .run()
    }

    function linkedNow() {
      return {
        tree: computer.db
          .select({linkedFolder: schema.trees.linkedFolder})
          .from(schema.trees)
          .get(),
        rows: computer.db
          .select({
            linked: schema.workingCopies.linked,
            headReplyId: schema.workingCopies.headReplyId,
          })
          .from(schema.workingCopies)
          .all(),
      }
    }

    const below = await computer.send(treeId, {parentReplyId: replyId})
    await computer.finish(treeId, below)
    link(replyId)

    expect((await previewOf(computer, file)).different).toMatchObject([
      {treeId, keepsLinkedFolder: true},
    ])

    await restoreAll(computer, file, [treeId])

    expect(linkedNow()).toEqual({
      tree: {linkedFolder: linked},
      rows: [{linked: true, headReplyId: replyId}],
    })

    const again = await computer.send(treeId, {parentReplyId: replyId})
    await computer.finish(treeId, again)

    const [edited] = computer.db
      .select({userEdit: schema.prompts.userEdit})
      .from(schema.prompts)
      .innerJoin(schema.replies, eq(schema.replies.promptId, schema.prompts.id))
      .where(eq(schema.replies.id, again))
      .all()

    expect(JSON.stringify(edited?.userEdit)).toContain('index.html')
    link(again)

    expect((await previewOf(computer, file)).different).toMatchObject([
      {treeId, keepsLinkedFolder: false},
    ])

    await restoreAll(computer, file, [treeId])

    expect(linkedNow()).toEqual({
      tree: {linkedFolder: null},
      rows: [{linked: false, headReplyId: replyId}],
    })
    expect(fs.readFileSync(path.join(linked, 'index.html'), 'utf8')).toBe(
      'mine'
    )
    fs.rmSync(linked, {recursive: true, force: true})
  })
})

describe('an Archive Restore refuses', () => {
  it('from a newer app, saying the app needs updating', async () => {
    const computer = archiveComputer()
    const {treeId} = await plainTree(computer, 'Later')
    const file = await computer.archive({kind: 'tree', treeId})

    const newer = rewritten(
      file,
      () => undefined,
      manifest => {
        manifest.version = 4
        manifest.added = 'a field this app has never seen'
      }
    )

    await expect(previewOf(computer, newer)).rejects.toThrow(TOO_NEW)
  })

  it('reads one made before version 2 and rebuilds its sessions from the Thread', async () => {
    const computer = archiveComputer()
    const {treeId, replyId} = await plainTree(computer, 'Older')
    computer.keepSession(replyId, 'session-older', 'archived')

    const older = rewritten(
      await computer.archive({kind: 'tree', treeId}),
      () => undefined,
      manifest => {
        manifest.version = 1
        delete manifest.dataFolder
      }
    )

    await computer.deleteTree(treeId)

    expect(await restoreAll(computer, older)).toEqual({restored: 1})
    expect(turnsOf(computer, treeId).replies).toEqual([
      {id: replyId, sessionId: 'session-older'},
    ])
    expect(sessionRows(computer)).toEqual([])
  })

  it('reads one made before version 3, whose Trees follow the global mode with no grants', async () => {
    const computer = archiveComputer()
    const {treeId} = await plainTree(computer, 'Older')
    computer.trees.setPermissionMode(treeId, 'supervised')
    const document = `trees/${treeId}/tree.json`

    const older = rewritten(
      await computer.archive({kind: 'tree', treeId}),
      entries => {
        const {
          permissionMode: _mode,
          grants: _grants,
          ...tree
        } = JSON.parse(new TextDecoder().decode(entries[document]))

        entries[document] = new TextEncoder().encode(JSON.stringify(tree))
      },
      manifest => {
        manifest.version = 2
      }
    )

    await computer.deleteTree(treeId)

    expect(await restoreAll(computer, older)).toEqual({restored: 1})
    expect(computer.trees.get(treeId)).toMatchObject({
      permissionMode: null,
      grants: [],
    })
  })

  it('a hostile Archive whose store holds a ref outside the app’s own, and writes nothing', async () => {
    const computer = archiveComputer()
    const {treeId} = await plainTree(computer, 'Hostile')
    const file = await computer.archive({kind: 'tree', treeId})
    await computer.deleteTree(treeId)

    const hostile = rewritten(file, entries => {
      const work = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-hostile-'))
      const bundle = path.join(work, 'store.bundle')
      fs.writeFileSync(bundle, entries[`trees/${treeId}/store.bundle`] ?? '')
      git(['init', '--bare', '--quiet', 'repo.git'], work)
      const repo = path.join(work, 'repo.git')
      git([
        '--git-dir',
        repo,
        'fetch',
        '--quiet',
        bundle,
        'refs/uz/*:refs/uz/*',
      ])

      const [commit = ''] = git([
        '--git-dir',
        repo,
        'for-each-ref',
        '--format=%(objectname)',
        'refs/uz/',
      ]).split('\n')

      git(['--git-dir', repo, 'update-ref', 'refs/heads/evil', commit])
      git(['--git-dir', repo, 'bundle', 'create', '--quiet', bundle, '--all'])
      entries[`trees/${treeId}/store.bundle`] = fs.readFileSync(bundle)
      removeWritable(work)
    })

    const restore = computer.restoring()
    const {archiveId} = await restore.open(computer.drop(hostile))

    await expect(
      restore.restore({
        archiveId,
        useArchived: [],
        useSettings: false,
        ...NO_PERMISSION_CHOICES,
      })
    ).rejects.toThrow(NOT_AN_ARCHIVE)
    expect(computer.trees.get(treeId)).toBeNull()
  })

  it('an Archive whose store holds an object git refuses, before any row is written', async () => {
    const computer = archiveComputer()
    const {treeId, replyId} = await plainTree(computer, 'Malformed')
    const file = await computer.archive({kind: 'tree', treeId})
    const below = await computer.send(treeId, {parentReplyId: replyId})
    await computer.finish(treeId, below)
    const mine = turnsOf(computer, treeId)
    const refs = git([`--git-dir=${storeOf(computer, treeId)}`, 'for-each-ref'])

    const malformed = rewritten(file, entries => {
      const work = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-malformed-'))
      const repo = path.join(work, 'repo.git')
      const bundle = path.join(work, 'store.bundle')
      git(['init', '--bare', '--quiet', repo])

      const commit = execFileSync(
        inject('gitProgram'),
        [
          '--git-dir',
          repo,
          'hash-object',
          '-t',
          'commit',
          '-w',
          '--literally',
          '--stdin',
        ],
        {
          encoding: 'utf8',
          input:
            'tree 4b825dc642cb6eb9a060e54bf8d69288fbee4904\nauthor no email\n\nBroken\n',
        }
      ).trim()

      git([
        '--git-dir',
        repo,
        'update-ref',
        `refs/uz/replies/${replyId}`,
        commit,
      ])
      git(['--git-dir', repo, 'bundle', 'create', '--quiet', bundle, '--all'])
      entries[`trees/${treeId}/store.bundle`] = fs.readFileSync(bundle)
      removeWritable(work)
    })

    const restore = computer.restoring()
    const {archiveId} = await restore.open(computer.drop(malformed))

    await expect(
      restore.restore({
        archiveId,
        useArchived: [treeId],
        useSettings: false,
        ...NO_PERMISSION_CHOICES,
      })
    ).rejects.toThrow(NOT_AN_ARCHIVE)
    expect(turnsOf(computer, treeId)).toEqual(mine)
    expect(
      git([`--git-dir=${storeOf(computer, treeId)}`, 'for-each-ref'])
    ).toBe(refs)
    expect(fs.readdirSync(path.dirname(storeOf(computer, treeId)))).toEqual([
      `${treeId}.git`,
    ])
  })

  it('an Archive holding a file its manifest doesn’t list, or bytes that don’t match it', async () => {
    const computer = archiveComputer()
    const {treeId} = await plainTree(computer, 'Tampered')
    const file = await computer.archive({kind: 'tree', treeId})
    const entries = unzipSync(fs.readFileSync(file))

    const extra = path.join(computer.userData, 'extra.uzarchive')
    fs.writeFileSync(
      extra,
      zipSync({...entries, 'trees/extra.txt': new Uint8Array([1])})
    )

    const changed = path.join(computer.userData, 'changed.uzarchive')
    const document = `trees/${treeId}/tree.json`
    const bytes = entries[document] ?? new Uint8Array()
    fs.writeFileSync(
      changed,
      zipSync({
        ...entries,
        [document]: bytes.map(byte => (byte === 0x48 ? 0x4a : byte)),
      })
    )

    await expect(previewOf(computer, extra)).rejects.toThrow(NOT_AN_ARCHIVE)
    await expect(previewOf(computer, changed)).rejects.toThrow(NOT_AN_ARCHIVE)
  })

  it('a hostile Archive whose attachment or shrunk copy is named for other bytes, at the preview', async () => {
    const computer = archiveComputer()
    const {treeId} = await photoTree(computer)
    const file = await computer.archive({kind: 'tree', treeId})

    for (const listed of [
      `attachments/${sha256(PNG)}`,
      `attachments/shrunk/${sha256(JPEG)}.jpg`,
    ]) {
      const hostile = rewritten(file, entries => {
        expect(entries[listed]).toBeDefined()
        entries[listed] = PDF
      })

      await expect(previewOf(computer, hostile)).rejects.toThrow(NOT_AN_ARCHIVE)
    }
  })

  it('an Archive whose attachment bytes don’t match its manifest, with Use archived, before any row is written', async () => {
    const computer = archiveComputer()
    const {treeId, replyId} = await photoTree(computer)
    const file = await computer.archive({kind: 'tree', treeId})
    const below = await computer.send(treeId, {parentReplyId: replyId})
    await computer.finish(treeId, below)
    const mine = turnsOf(computer, treeId)

    const entries = unzipSync(fs.readFileSync(file))
    const listed = `attachments/${sha256(PNG)}`
    const damaged = path.join(computer.userData, 'damaged.uzarchive')
    fs.writeFileSync(
      damaged,
      zipSync({
        ...entries,
        [listed]: (entries[listed] ?? new Uint8Array()).map(byte => 255 - byte),
      })
    )

    const restore = computer.restoring()
    const {archiveId} = await restore.open(computer.drop(damaged))

    await expect(
      restore.restore({
        archiveId,
        useArchived: [treeId],
        useSettings: false,
        ...NO_PERMISSION_CHOICES,
      })
    ).rejects.toThrow(NOT_AN_ARCHIVE)
    expect(turnsOf(computer, treeId)).toEqual(mine)
  })

  it('an Archive of everything without its Settings, before Also use the Settings shows', async () => {
    const computer = archiveComputer()
    await plainTree(computer, 'Unsettled')

    const unsettled = rewritten(
      await computer.archive({kind: 'everything'}),
      entries => {
        delete entries['settings.json']
      }
    )

    await expect(previewOf(computer, unsettled)).rejects.toThrow(NOT_AN_ARCHIVE)
  })

  it('when the Trees don’t fit, saying how much space it needs', async () => {
    const computer = archiveComputer()
    const {treeId} = await plainTree(computer, 'Roomy')
    const file = await computer.archive({kind: 'tree', treeId})
    await computer.deleteTree(treeId)

    const restore = computer.restoring({freeSpace: async () => 512 * MIB})
    const {archiveId} = await restore.open(computer.drop(file))

    await expect(
      restore.restore({
        archiveId,
        useArchived: [],
        useSettings: false,
        ...NO_PERMISSION_CHOICES,
      })
    ).rejects.toThrow(
      'Restoring this Archive needs 1 GiB free, and only 512 MiB is free. Free up space, then try again.'
    )
    expect(computer.trees.get(treeId)).toBeNull()
  })
})

describe('an Archive the system opens the app with', () => {
  it('reaches the window as ARCHIVE_OPENED, again for each window that connects, until it is opened', async () => {
    const computer = archiveComputer()
    const {treeId} = await plainTree(computer, 'Clicked')
    const file = await computer.archive({kind: 'tree', treeId})
    const restore = computer.restoring()

    restore.systemOpened(path.join(computer.userData, 'notes.txt'))
    restore.systemOpened(file)
    restore.windowConnected()

    const opened = computer.events.filter(({type}) => type === 'ARCHIVE_OPENED')
    expect(opened).toHaveLength(2)

    const [first] = opened
    const fileId = first?.type === 'ARCHIVE_OPENED' ? first.fileId : ''
    expect(await restore.open(fileId)).toMatchObject({
      added: [],
      same: [{treeId}],
    })

    restore.windowConnected()
    expect(
      computer.events.filter(({type}) => type === 'ARCHIVE_OPENED')
    ).toHaveLength(2)
  })
})

it('gives an Archive picked in the open dialog an id the window opens it by, and none when the user cancels', async () => {
  const computer = archiveComputer()
  const {treeId} = await plainTree(computer, 'Picked')
  const file = await computer.archive({kind: 'tree', treeId})
  let picked: string | null = file

  const restore = computer.restoring({
    desktop: {pickFile: async () => picked},
  })

  const {fileId} = await restore.pick()

  expect(await restore.open(fileId ?? '')).toMatchObject({
    same: [{treeId}],
  })

  picked = null

  expect(await restore.pick()).toEqual({fileId: null})
})

/**
 * Windows itself refuses to move a folder while a file inside it is open;
 * elsewhere the refusal is faked.
 */
function refuseMove(from: fs.PathLike, move: () => void) {
  if (process.platform !== 'win32') {
    throw Object.assign(new Error('EPERM'), {code: 'EPERM'})
  }

  const open = fs.openSync(path.join(String(from), 'HEAD'), 'r')

  try {
    move()
  } finally {
    fs.closeSync(open)
  }
}

function holdStagedStore(treeId: string, times = Infinity) {
  const rename = fs.renameSync
  let refused = 0

  const spy = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
    const held = path.basename(String(from)) === `${treeId}.restoring`

    if (held && refused < times) {
      refused++
      refuseMove(from, () => rename(from, to))
    } else {
      rename(from, to)
    }
  })

  return {refused: () => refused, letGo: () => spy.mockRestore()}
}

function storesLeft(computer: ArchiveComputer) {
  return fs.readdirSync(path.join(computer.userData, 'tree-stores')).toSorted()
}

async function changedTree(computer: ArchiveComputer, title: string) {
  const {treeId, replyId} = await plainTree(computer, title)
  const file = await computer.archive({kind: 'tree', treeId})
  const mine = await computer.send(treeId, {parentReplyId: replyId})
  const folder = computer.startOf(mine)?.workingCopy ?? ''
  fs.writeFileSync(path.join(folder, 'notes.md'), 'Only mine')
  await computer.finish(treeId, mine)

  return {treeId, replyId, file, mine, folder}
}

describe('a Tree whose files another program is using', () => {
  it('gets its archived files once the program lets go', async () => {
    const computer = archiveComputer()
    const {treeId, replyId, file} = await changedTree(computer, 'Budget')
    const held = holdStagedStore(treeId, 1)

    expect(await restoreAll(computer, file, [treeId])).toEqual({restored: 1})

    expect(held.refused()).toBe(1)
    expect(turnsOf(computer, treeId).replies).toMatchObject([{id: replyId}])
    expect(shown(computer, treeId, `refs/uz/replies/${replyId}:notes.md`)).toBe(
      'Budget'
    )
    expect(storesLeft(computer)).toEqual([`${treeId}.git`])
  })

  it('keeps its own Turns, Snapshots and Working copy while the program doesn’t, says what to do, and is restored on another try', async () => {
    const computer = archiveComputer()

    const {treeId, replyId, file, mine, folder} = await changedTree(
      computer,
      'Budget'
    )

    const turns = turnsOf(computer, treeId)
    const held = holdStagedStore(treeId)

    await expect(restoreAll(computer, file, [treeId])).rejects.toThrow(
      /“Budget”, so it wasn’t fully restored/u
    )

    expect(turnsOf(computer, treeId)).toEqual(turns)
    expect(shown(computer, treeId, `refs/uz/replies/${mine}:notes.md`)).toBe(
      'Only mine'
    )
    expect(fs.readFileSync(path.join(folder, 'notes.md'), 'utf8')).toBe(
      'Only mine'
    )
    expect(storesLeft(computer)).toEqual([`${treeId}.git`])

    held.letGo()

    expect(await restoreAll(computer, file, [treeId])).toEqual({restored: 1})
    expect(turnsOf(computer, treeId).replies).toMatchObject([{id: replyId}])
  })

  it('costs the other Trees in the Archive nothing, and the message names it', async () => {
    const computer = archiveComputer()
    const first = await plainTree(computer, 'First')
    const held = await plainTree(computer, 'Held')
    const last = await plainTree(computer, 'Last')
    const file = await computer.archive({kind: 'everything'})

    for (const {treeId} of [first, held, last]) {
      await computer.deleteTree(treeId)
    }

    holdStagedStore(held.treeId)

    await expect(restoreAll(computer, file)).rejects.toThrow(
      /“Held”, so it wasn’t fully restored.*Everything else was restored\.$/u
    )

    for (const [title, {treeId, replyId}] of [
      ['First', first],
      ['Last', last],
    ] as const) {
      expect(
        shown(computer, treeId, `refs/uz/replies/${replyId}:notes.md`)
      ).toBe(title)
      expect(computer.events).toContainEqual(
        expect.objectContaining({
          type: 'TREE_CREATED',
          tree: expect.objectContaining({id: treeId}),
        })
      )
    }

    expect(turnsOf(computer, held.treeId).replies).toEqual([])
  })

  it('has its own files put back at the next launch when even they can’t be moved back, and the message says so', async () => {
    const computer = archiveComputer()

    const {treeId, file, mine, folder} = await changedTree(computer, 'Budget')

    const rename = fs.renameSync
    vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (/\.restoring$|\.replaced-/u.test(String(from))) {
        throw Object.assign(new Error('EPERM'), {code: 'EPERM'})
      }

      rename(from, to)
    })

    await expect(restoreAll(computer, file, [treeId])).rejects.toThrow(
      /“Budget”, so some of them are out of place/u
    )

    const refused =
      'Some of this Tree’s files are out of place, because another program was using them. Close any program that may have them open, then try again.'

    await expect(computer.send(treeId, {parentReplyId: mine})).rejects.toThrow(
      refused
    )
    await expect(computer.archive({kind: 'tree', treeId})).rejects.toThrow(
      new RegExp(`^${refused.replaceAll('.', String.raw`\.`)}$`, 'u')
    )
    await expect(
      computer.treeFiles.workInFolder({
        treeId,
        replyId: mine,
        folder: fs.mkdtempSync(path.join(os.tmpdir(), 'uz-linked-')),
      })
    ).rejects.toThrow(refused)
    await expect(
      computer.treeFiles.putThreadInFolder(treeId, mine)
    ).rejects.toThrow(refused)

    vi.restoreAllMocks()
    computer.treeFiles.clearUnfinishedRestores()

    expect(shown(computer, treeId, `refs/uz/replies/${mine}:notes.md`)).toBe(
      'Only mine'
    )
    expect(fs.readFileSync(path.join(folder, 'notes.md'), 'utf8')).toBe(
      'Only mine'
    )
    await expect.poll(() => storesLeft(computer)).toEqual([`${treeId}.git`])
  })
})

it('restores a Tree’s attachments on another try when they were in use, though its Turns are already here', async () => {
  const computer = archiveComputer()
  const {treeId} = await photoTree(computer)
  const file = await computer.archive({kind: 'tree', treeId})
  await computer.deleteTree(treeId)

  let held = true

  const restore = computer.restoring({
    attachments: {
      ...computer.attachments,
      restoreOriginal: async (...args) => {
        if (held) throw Object.assign(new Error('EBUSY'), {code: 'EBUSY'})

        await computer.attachments.restoreOriginal(...args)
      },
    },
  })

  const {archiveId} = await restore.open(computer.drop(file))

  const request = {
    archiveId,
    useArchived: [],
    useSettings: false,
    ...NO_PERMISSION_CHOICES,
  }

  await expect(restore.restore(request)).rejects.toThrow(
    'Another program is using the files of “Photo”'
  )

  expect(await previewOf(computer, file)).toMatchObject({
    different: [{treeId, missing: 'attachments'}],
  })

  held = false

  expect(await restore.restore(request)).toEqual({restored: 1})
  expect(
    fs.existsSync(path.join(computer.attachmentsDir, sha256(PNG), 'photo.png'))
  ).toBe(true)
})

it('leaves a Tree switched to Keep mine alone on another try, after Use archived failed', async () => {
  const computer = archiveComputer()
  const {treeId} = await plainTree(computer, 'Budget')
  const file = await computer.archive({kind: 'tree', treeId})
  computer.trees.rename(treeId, 'Mine')
  await computer.treeFiles.removeTree(treeId)
  holdStagedStore(treeId)

  const restore = computer.restoring()
  const {archiveId} = await restore.open(computer.drop(file))

  const request = {archiveId, useSettings: false, ...NO_PERMISSION_CHOICES}

  await expect(
    restore.restore({...request, useArchived: [treeId]})
  ).rejects.toThrow(/“Budget”, so it wasn’t fully restored/u)

  expect(await restore.restore({...request, useArchived: []})).toEqual({
    restored: 0,
  })
  expect(computer.trees.get(treeId)).toMatchObject({title: 'Mine'})
  expect((await previewOf(computer, file)).different).toMatchObject([
    {treeId, missing: 'files'},
  ])
})

it('names every Tree when an attachment stays locked while it is unzipped, and restores none', async () => {
  const computer = archiveComputer()
  const photo = await photoTree(computer)
  const plain = await plainTree(computer, 'Plain')
  const file = await computer.archive({kind: 'everything'})

  for (const {treeId} of [photo, plain]) await computer.deleteTree(treeId)

  const {rename} = fs.promises
  vi.spyOn(fs.promises, 'rename').mockImplementation(async (from, to) => {
    const attachment = String(from).includes(
      `${path.sep}attachments${path.sep}`
    )

    if (attachment && String(from).endsWith('.part')) {
      throw Object.assign(new Error('EPERM'), {code: 'EPERM'})
    }

    await rename(from, to)
  })

  await expect(restoreAll(computer, file)).rejects.toThrow(
    /(?=.*“Photo”)(?=.*“Plain”).*so they weren’t fully restored/u
  )
  expect(computer.trees.list()).toEqual([])
})

it('offers a Tree an earlier Restore left without its files, though its Turns match, and brings them back', async () => {
  const computer = archiveComputer()
  const {treeId, replyId} = await plainTree(computer, 'Budget')
  const file = await computer.archive({kind: 'tree', treeId})
  await computer.treeFiles.removeTree(treeId)

  expect(await previewOf(computer, file)).toMatchObject({
    different: [{treeId, missing: 'files'}],
    same: [],
  })

  expect(await restoreAll(computer, file, [treeId])).toEqual({restored: 1})
  expect(shown(computer, treeId, `refs/uz/replies/${replyId}:notes.md`)).toBe(
    'Budget'
  )
  expect((await previewOf(computer, file)).same).toMatchObject([{treeId}])
})
