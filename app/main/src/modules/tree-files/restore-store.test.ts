import type {Database} from '#modules/database/main'
import type {Desktop} from './desktop'

import {openDatabase} from '#modules/database/main'
import {createHash, randomUUID} from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, expect, inject, it, vi} from 'vitest'

import {storeOfTree} from './folder'
import {createGit} from './git'
import {largeFileIn} from './large-files'
import {createTreeFiles} from './main'
import {EMPTY_TREE, storeExists, takeSnapshot} from './store'
import {removeFolder} from './test-cleanup'

const migrationsFolder = path.resolve(import.meta.dirname, '../../../drizzle')

let root: string
let db: Database
let git: ReturnType<typeof createGit>
let treeId: string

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
  pickFile: unused,
  thumbnail: unused,
}

function treeFilesIn(userData: string) {
  return createTreeFiles({
    db,
    userData,
    tempDir: path.join(root, 'temp'),
    desktop: noDesktop,
    publish: () => undefined,
    onFailure: error => {
      throw error
    },
    gitProgram: () => inject('gitProgram'),
    onWaitingForGit: unused,
  })
}

const NO_ROWS = {check: () => undefined, writeRows: () => undefined}

async function restoreFrom(
  treeFiles: ReturnType<typeof treeFilesIn>,
  from: Parameters<ReturnType<typeof treeFilesIn>['stageStore']>[1]
) {
  await treeFiles.restoreStore(
    treeId,
    await treeFiles.stageStore(treeId, from),
    NO_ROWS
  )
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-restore-store-'))
  db = openDatabase({file: ':memory:', migrationsFolder})
  git = createGit(inject('gitProgram'), process.env)
  treeId = randomUUID()
})

afterEach(() => {
  vi.restoreAllMocks()
  removeFolder(root)
})

async function snapshot(
  userData: string,
  replyId: string,
  files: Record<string, string>,
  parent: string | null
) {
  const folder = path.join(root, 'snapshotted')

  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(folder, name)), {recursive: true})
    fs.writeFileSync(path.join(folder, name), text)
  }

  return takeSnapshot(
    git,
    {
      store: storeOfTree(userData, treeId),
      folder,
      index: path.join(root, 'snapshot-index'),
    },
    {replyId, parent}
  )
}

async function refsIn(userData: string) {
  const listed = await git({store: storeOfTree(userData, treeId)}, [
    'for-each-ref',
    '--format=%(refname) %(objectname)',
  ])

  return listed.split('\n').filter(Boolean)
}

async function contentAt(userData: string, commit: string, name: string) {
  return git({store: storeOfTree(userData, treeId)}, [
    'cat-file',
    'blob',
    `${commit}:${name}`,
  ])
}

it('lists a bundled store’s refs, and brings its Snapshots back under them, files and all, on another computer', async () => {
  const userData = path.join(root, 'user-data')
  const first = await snapshot(userData, 'reply-1', {'a.md': 'first'}, null)
  const second = await snapshot(userData, 'reply-2', {'a.md': 'second'}, first)
  const bundle = path.join(root, 'store.bundle')
  await treeFilesIn(userData).bundleStore(treeId, bundle)

  const elsewhere = path.join(root, 'elsewhere')
  const restoring = treeFilesIn(elsewhere)
  const heads = await restoring.bundleHeads(bundle)

  expect(heads).toEqual([
    {ref: 'refs/uz/replies/reply-1', commit: first},
    {ref: 'refs/uz/replies/reply-2', commit: second},
  ])

  await restoreFrom(restoring, {
    bundle,
    refs: heads.map(({ref}) => ref),
    largeFiles: [],
  })

  expect(await refsIn(elsewhere)).toEqual([
    `refs/uz/replies/reply-1 ${first}`,
    `refs/uz/replies/reply-2 ${second}`,
  ])
  expect(await contentAt(elsewhere, first, 'a.md')).toBe('first')
  expect(await contentAt(elsewhere, second, 'a.md')).toBe('second')
})

async function bundleOf(userData: string, name: string, args: string[]) {
  const bundle = path.join(root, name)
  await git({store: storeOfTree(userData, treeId)}, [
    'bundle',
    'create',
    '--quiet',
    bundle,
    ...args,
  ])

  return bundle
}

it('restores only the refs asked for, never another the bundle holds', async () => {
  const userData = path.join(root, 'user-data')
  const first = await snapshot(userData, 'reply-1', {'a.md': 'first'}, null)
  const second = await snapshot(userData, 'reply-2', {'a.md': 'second'}, first)
  const bundle = await bundleOf(userData, 'store.bundle', ['--all'])

  const elsewhere = path.join(root, 'elsewhere')
  await restoreFrom(treeFilesIn(elsewhere), {
    bundle,
    refs: ['refs/uz/replies/reply-2'],
    largeFiles: [],
  })

  expect(await refsIn(elsewhere)).toEqual([`refs/uz/replies/reply-2 ${second}`])
})

it('lists a ref outside the app’s own, so the caller can refuse the bundle', async () => {
  const userData = path.join(root, 'user-data')
  const commit = await snapshot(userData, 'reply-1', {'a.md': 'first'}, null)
  await git({store: storeOfTree(userData, treeId)}, [
    'update-ref',
    'refs/heads/main',
    commit,
  ])
  const bundle = await bundleOf(userData, 'store.bundle', ['--all'])

  expect(await treeFilesIn(userData).bundleHeads(bundle)).toContainEqual({
    ref: 'refs/heads/main',
    commit,
  })
})

it('refuses a bundle that needs commits it doesn’t hold, and one git can’t read', async () => {
  const userData = path.join(root, 'user-data')
  const first = await snapshot(userData, 'reply-1', {'a.md': 'first'}, null)
  const store = storeOfTree(userData, treeId)

  const child = await git({store}, [
    'commit-tree',
    `${first}^{tree}`,
    '-p',
    first,
    '-m',
    'Child',
  ])

  await git({store}, ['update-ref', 'refs/uz/child', child.trim()])

  const partial = await bundleOf(userData, 'partial.bundle', [
    `${first}..refs/uz/child`,
  ])

  const junk = path.join(root, 'junk.bundle')
  fs.writeFileSync(junk, 'Not a bundle\n\nat all')
  const treeFiles = treeFilesIn(path.join(root, 'elsewhere'))

  await expect(treeFiles.bundleHeads(partial)).rejects.toThrow(
    'needs commits it doesn’t hold'
  )
  await expect(treeFiles.bundleHeads(junk)).rejects.toThrow(
    'does not look like a v2 or v3 bundle file'
  )
})

function filesOfTree(userData: string) {
  const first = path.join(userData, 'trees', treeId, 'a.md')
  const other = path.join(userData, 'working-copies', treeId, 'b', 'a.md')

  for (const file of [first, other]) {
    fs.mkdirSync(path.dirname(file), {recursive: true})
    fs.writeFileSync(file, 'by hand')
  }

  return [first, other]
}

function largeFile(text: string) {
  const hash = createHash('sha256').update(text).digest('hex')
  const file = path.join(root, 'archived-large-files', hash)
  fs.mkdirSync(path.dirname(file), {recursive: true})
  fs.writeFileSync(file, text)

  return {hash, file}
}

it('replaces the Tree’s store, large files and Working copy folders with the archived store', async () => {
  const userData = path.join(root, 'user-data')
  const archived = await snapshot(userData, 'reply-1', {'a.md': 'old'}, null)
  const bundle = await bundleOf(userData, 'store.bundle', ['--all'])
  await snapshot(userData, 'reply-2', {'a.md': 'new'}, archived)
  const folders = filesOfTree(userData)
  const {hash, file} = largeFile('a large file')
  fs.mkdirSync(path.dirname(largeFileIn(storeOfTree(userData, treeId), hash)))
  fs.copyFileSync(file, largeFileIn(storeOfTree(userData, treeId), hash))

  await restoreFrom(treeFilesIn(userData), {
    bundle,
    refs: ['refs/uz/replies/reply-1'],
    largeFiles: [],
  })

  expect(await refsIn(userData)).toEqual([
    `refs/uz/replies/reply-1 ${archived}`,
  ])
  expect(folders.filter(folder => fs.existsSync(folder))).toEqual([])
  expect(fs.existsSync(largeFileIn(storeOfTree(userData, treeId), hash))).toBe(
    false
  )
})

it('leaves a Tree restored without a bundle with no store, and its large files in read-only', async () => {
  const userData = path.join(root, 'user-data')
  await snapshot(userData, 'reply-1', {'a.md': 'mine'}, null)
  const {hash, file} = largeFile('a large file')

  await restoreFrom(treeFilesIn(userData), {
    bundle: null,
    refs: [],
    largeFiles: [file],
  })

  const kept = largeFileIn(storeOfTree(userData, treeId), hash)

  expect(storeExists(storeOfTree(userData, treeId))).toBe(false)
  expect(fs.readFileSync(kept, 'utf8')).toBe('a large file')
  expect(fs.statSync(kept).mode % 0o1000).toBe(0o444)
})

it('refuses a ref outside the app’s own, or a large file not named by its hash, before changing anything', async () => {
  const userData = path.join(root, 'user-data')
  const mine = await snapshot(userData, 'reply-1', {'a.md': 'mine'}, null)
  const bundle = await bundleOf(userData, 'store.bundle', ['--all'])
  const treeFiles = treeFilesIn(userData)
  const misnamed = path.join(root, 'notes.md')
  fs.writeFileSync(misnamed, 'not large')

  await expect(
    treeFiles.stageStore(treeId, {
      bundle,
      refs: ['refs/uz/replies/reply-1', 'refs/heads/main'],
      largeFiles: [],
    })
  ).rejects.toThrow(
    'Only the app’s own refs are restored, not refs/heads/main.'
  )
  await expect(
    treeFiles.stageStore(treeId, {
      bundle,
      refs: ['refs/uz/replies/reply-1'],
      largeFiles: [misnamed],
    })
  ).rejects.toThrow(`The large file ${misnamed} isn’t named by its SHA-256.`)
  expect(await refsIn(userData)).toEqual([`refs/uz/replies/reply-1 ${mine}`])
})

it('refuses a bundle holding a malformed object, keeping the store the Tree had and leaving nothing half made', async () => {
  const userData = path.join(root, 'user-data')
  const mine = await snapshot(userData, 'reply-1', {'a.md': 'mine'}, null)
  const store = storeOfTree(userData, treeId)

  const malformed = await git(
    {store},
    ['hash-object', '-t', 'commit', '-w', '--literally', '--stdin'],
    `tree ${EMPTY_TREE}\nauthor no email\n\nBroken\n`
  )

  await git({store}, ['update-ref', 'refs/uz/broken', malformed.trim()])
  const bundle = await bundleOf(userData, 'store.bundle', ['refs/uz/broken'])
  await git({store}, ['update-ref', '-d', 'refs/uz/broken'])

  await expect(
    treeFilesIn(userData).stageStore(treeId, {
      bundle,
      refs: ['refs/uz/broken'],
      largeFiles: [],
    })
  ).rejects.toThrow('fsck error')
  expect(await refsIn(userData)).toEqual([`refs/uz/replies/reply-1 ${mine}`])
  expect(fs.readdirSync(path.dirname(store))).toEqual([path.basename(store)])
})

it('keeps the sweep at launch off a store staged for a Tree whose rows aren’t written yet, and lets it remove one a quit Restore left', async () => {
  const userData = path.join(root, 'user-data')
  const archived = await snapshot(userData, 'reply-1', {'a.md': 'old'}, null)
  const bundle = await bundleOf(userData, 'store.bundle', ['--all'])
  const elsewhere = path.join(root, 'elsewhere')
  const restoring = treeFilesIn(elsewhere)

  const staged = await restoring.stageStore(treeId, {
    bundle,
    refs: ['refs/uz/replies/reply-1'],
    largeFiles: [],
  })

  await restoring.removeFoldersWithoutTree()
  await restoring.restoreStore(treeId, staged, NO_ROWS)

  expect(await refsIn(elsewhere)).toEqual([
    `refs/uz/replies/reply-1 ${archived}`,
  ])

  const quit = await treeFilesIn(userData).stageStore(treeId, {
    bundle,
    refs: ['refs/uz/replies/reply-1'],
    largeFiles: [],
  })

  await treeFilesIn(userData).removeFoldersWithoutTree()

  expect(quit.store).not.toBeNull()
  expect(fs.existsSync(quit.store ?? '')).toBe(false)
})

it('puts the Tree’s store, large files and Working copies back when its rows can’t be written', async () => {
  const userData = path.join(root, 'user-data')
  const mine = await snapshot(userData, 'reply-1', {'a.md': 'mine'}, null)
  const bundle = await bundleOf(userData, 'store.bundle', ['--all'])
  const folders = filesOfTree(userData)
  const store = storeOfTree(userData, treeId)
  const own = largeFile('my large file')
  fs.mkdirSync(path.dirname(largeFileIn(store, own.hash)))
  fs.copyFileSync(own.file, largeFileIn(store, own.hash))
  const treeFiles = treeFilesIn(userData)

  const staged = await treeFiles.stageStore(treeId, {
    bundle,
    refs: ['refs/uz/replies/reply-1'],
    largeFiles: [largeFile('an archived large file').file],
  })

  await git({store}, ['update-ref', 'refs/uz/replies/reply-2', mine])

  await expect(
    treeFiles.restoreStore(treeId, staged, {
      check: () => undefined,
      writeRows: () => {
        throw new Error('The disk is full.')
      },
    })
  ).rejects.toThrow('The disk is full.')

  expect(await refsIn(userData)).toEqual([
    `refs/uz/replies/reply-1 ${mine}`,
    `refs/uz/replies/reply-2 ${mine}`,
  ])
  expect(folders.map(file => fs.readFileSync(file, 'utf8'))).toEqual([
    'by hand',
    'by hand',
  ])
  expect(fs.readdirSync(path.dirname(largeFileIn(store, own.hash)))).toEqual([
    own.hash,
  ])
  expect(fs.readdirSync(path.dirname(store)).toSorted()).toEqual([
    `${treeId}.git`,
    `${treeId}.large-files`,
  ])
})

it('clears what a quit Restore staged and what a finished one replaced at launch, keeping the Tree’s own store', async () => {
  const userData = path.join(root, 'user-data')
  const mine = await snapshot(userData, 'reply-1', {'a.md': 'mine'}, null)
  const stores = path.dirname(storeOfTree(userData, treeId))
  const replaced = path.join(stores, `${treeId}.replaced-${randomUUID()}`)

  for (const folder of [
    path.join(stores, `${treeId}.restoring`),
    path.join(stores, `${treeId}.restoring.large-files`),
    path.join(replaced, 'store'),
    path.join(replaced, 'large-files'),
  ]) {
    fs.mkdirSync(folder, {recursive: true})
  }

  fs.writeFileSync(path.join(replaced, 'replaced'), '')

  treeFilesIn(userData).clearUnfinishedRestores()

  await expect.poll(() => fs.readdirSync(stores)).toEqual([`${treeId}.git`])
  expect(await refsIn(userData)).toEqual([`refs/uz/replies/reply-1 ${mine}`])
})

it('puts the Tree’s own files back over the archived ones when a quit came before its rows were written', async () => {
  const userData = path.join(root, 'user-data')
  const mine = await snapshot(userData, 'reply-1', {'a.md': 'mine'}, null)
  const store = storeOfTree(userData, treeId)
  const stores = path.dirname(store)
  const aside = path.join(stores, `${treeId}.replaced-${randomUUID()}`)
  fs.mkdirSync(aside)
  fs.renameSync(store, path.join(aside, 'store'))
  await snapshot(userData, 'reply-2', {'a.md': 'archived'}, null)

  treeFilesIn(userData).clearUnfinishedRestores()

  expect(await refsIn(userData)).toEqual([`refs/uz/replies/reply-1 ${mine}`])
  await expect.poll(() => fs.readdirSync(stores)).toEqual([`${treeId}.git`])
})

it('keeps the restored store at the next launch when removing the replaced one was cut short', async () => {
  const userData = path.join(root, 'user-data')
  const archived = await snapshot(userData, 'reply-1', {'a.md': 'old'}, null)
  const bundle = await bundleOf(userData, 'store.bundle', ['--all'])
  await snapshot(userData, 'reply-2', {'a.md': 'new'}, archived)
  const stores = path.dirname(storeOfTree(userData, treeId))
  const {rm} = fs.promises

  // As a recursive removal does on a locked folder: the rest goes first.
  vi.spyOn(fs.promises, 'rm').mockImplementation(async (target, options) => {
    if (!String(target).includes('.replaced-')) return rm(target, options)

    for (const lost of ['replaced', 'objects', 'store/objects']) {
      await rm(path.join(String(target), lost), {recursive: true, force: true})
    }

    throw Object.assign(new Error('EACCES'), {code: 'EACCES'})
  })

  await restoreFrom(treeFilesIn(userData), {
    bundle,
    refs: ['refs/uz/replies/reply-1'],
    largeFiles: [],
  })
  vi.restoreAllMocks()
  treeFilesIn(userData).clearUnfinishedRestores()

  await expect.poll(() => fs.readdirSync(stores)).toEqual([`${treeId}.git`])
  expect(await refsIn(userData)).toEqual([
    `refs/uz/replies/reply-1 ${archived}`,
  ])
  expect(await contentAt(userData, archived, 'a.md')).toBe('old')
})
