import type {VersionedFolder} from './store'

import {createHash} from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, describe, expect, inject, it} from 'vitest'

import {changedFiles} from './changes'
import {createGit} from './git'
import {checkOut, storeExists, takeSnapshot} from './store'
import {switchTo} from './swap-store'
import {removeFolder} from './test-cleanup'

let root: string
let copy: VersionedFolder
let git: ReturnType<typeof createGit>

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-tree-files-'))
  copy = {
    store: path.join(root, 'store.git'),
    folder: path.join(root, 'folder'),
    index: path.join(root, 'store.git', 'uz-index'),
  }
  fs.mkdirSync(copy.folder)
  git = createGit(inject('gitProgram'), process.env)
})

afterEach(() => {
  removeFolder(root)
})

function write(name: string, text: string) {
  const file = path.join(copy.folder, name)
  fs.mkdirSync(path.dirname(file), {recursive: true})
  fs.writeFileSync(file, text)
}

async function snapshot(replyId: string, parent: string | null) {
  return takeSnapshot(git, copy, {replyId, parent})
}

async function filesIn(commit: string) {
  const listed = await git({store: copy.store}, [
    'ls-tree',
    '-r',
    '--name-only',
    '-z',
    commit,
  ])

  return listed.split('\0').filter(Boolean)
}

async function contentAt(commit: string, name: string) {
  return git({store: copy.store}, ['cat-file', 'blob', `${commit}:${name}`])
}

it('keeps the files as they stood at each Reply, under a ref of that Reply’s own', async () => {
  write('notes.md', 'first')
  const first = await snapshot('reply-1', null)

  write('notes.md', 'second')
  write('src/app.ts', 'export {}')
  const second = await snapshot('reply-2', first)

  expect(await contentAt(first, 'notes.md')).toBe('first')
  expect(await filesIn(first)).toEqual(['notes.md'])
  expect(await contentAt(second, 'notes.md')).toBe('second')
  expect(await filesIn(second)).toEqual(['notes.md', 'src/app.ts'])

  const refs = await git({store: copy.store}, [
    'for-each-ref',
    '--format=%(refname) %(objectname)',
  ])

  expect(refs.trim().split('\n')).toEqual([
    `refs/uz/replies/reply-1 ${first}`,
    `refs/uz/replies/reply-2 ${second}`,
  ])
})

it('gives a Reply that changed nothing its parent’s Snapshot, and writes no ref for it', async () => {
  write('notes.md', 'first')
  const first = await snapshot('reply-1', null)

  expect(await snapshot('reply-2', first)).toBe(first)

  const refs = await git({store: copy.store}, [
    'for-each-ref',
    '--format=%(refname)',
  ])

  expect(refs.trim()).toBe('refs/uz/replies/reply-1')
})

it('lists what each Reply created, edited and deleted, with the size it left each file at', async () => {
  write('kept.md', 'same')
  write('gone.md', 'bye')
  write('sub/é b.md', 'one')
  const first = await snapshot('reply-1', null)

  fs.rmSync(path.join(copy.folder, 'gone.md'))
  write('sub/é b.md', 'three!')
  write('new.txt', '12345')
  const second = await snapshot('reply-2', first)

  const changed = await changedFiles(git, copy.store, [
    {turnId: 'reply-1', from: null, to: first},
    {turnId: 'unchanged', from: first, to: first},
    {turnId: 'reply-2', from: first, to: second},
  ])

  expect(changed.get('reply-1')).toEqual([
    {path: 'gone.md', change: 'created', size: 3},
    {path: 'kept.md', change: 'created', size: 4},
    {path: 'sub/é b.md', change: 'created', size: 3},
  ])
  expect(changed.has('unchanged')).toBe(false)
  expect(changed.get('reply-2')).toEqual([
    {path: 'gone.md', change: 'deleted', size: null},
    {path: 'new.txt', change: 'created', size: 5},
    {path: 'sub/é b.md', change: 'edited', size: 6},
  ])
})

it.skipIf(process.platform === 'win32')(
  'lists no file whose mode alone changed',
  async () => {
    write('run.sh', 'echo hi')
    write('notes.md', 'first')
    const first = await snapshot('reply-1', null)

    fs.chmodSync(path.join(copy.folder, 'run.sh'), 0o755)
    write('notes.md', 'second')
    const second = await snapshot('reply-2', first)

    const changed = await changedFiles(git, copy.store, [
      {turnId: 'reply-2', from: first, to: second},
    ])

    expect(changed.get('reply-2')).toEqual([
      {path: 'notes.md', change: 'edited', size: 6},
    ])
  }
)

async function ownRepository(name: string, {commit}: {commit: boolean}) {
  const nested = {store: path.join(copy.folder, name, '.git')}
  await git(nested, ['init', '--quiet'])

  if (!commit) return

  const tree = await git(nested, ['write-tree'])
  const head = await git(nested, ['commit-tree', tree.trim(), '-m', 'theirs'])
  await git(nested, ['update-ref', 'HEAD', head.trim()])
}

it('keeps the files of a folder that is a git repository of its own, with a commit or none, at any depth, and what changes in them later', async () => {
  write('notes.md', 'mine')
  write('vendor/lib/readme.md', 'theirs')
  write('vendor/lib/.gitignore', '*.log\n')
  write('vendor/lib/build.log', 'noise')
  write('scratch/plan.md', 'draft')
  write('scratch/inner/deep.md', 'deep')
  await ownRepository('vendor/lib', {commit: true})
  await ownRepository('scratch', {commit: false})
  await ownRepository('scratch/inner', {commit: false})

  const first = await snapshot('reply-1', null)

  write('vendor/lib/readme.md', 'theirs, edited')
  write('scratch/inner/deeper.md', 'deeper')
  fs.rmSync(path.join(copy.folder, 'scratch/plan.md'))
  const second = await snapshot('reply-2', first)

  expect(await filesIn(first)).toEqual([
    'notes.md',
    'scratch/inner/deep.md',
    'scratch/plan.md',
    'vendor/lib/.gitignore',
    'vendor/lib/readme.md',
  ])
  expect(
    (
      await changedFiles(git, copy.store, [
        {turnId: 'reply-2', from: first, to: second},
      ])
    ).get('reply-2')
  ).toEqual([
    {path: 'scratch/inner/deeper.md', change: 'created', size: 6},
    {path: 'scratch/plan.md', change: 'deleted', size: null},
    {path: 'vendor/lib/readme.md', change: 'edited', size: 14},
  ])
})

it('keeps the files of a nested repository with a commit when git fails taking it out of the index', async () => {
  const ownGit = git
  git = async (target, args, input) => {
    if (args[0] === 'update-index') throw new Error('update-index failed')

    return ownGit(target, args, input)
  }

  write('notes.md', 'mine')
  write('vendor/lib/readme.md', 'theirs')
  await ownRepository('vendor/lib', {commit: true})

  const first = await snapshot('reply-1', null)

  expect(await filesIn(first)).toEqual(['notes.md', 'vendor/lib/readme.md'])
})

it('takes a Snapshot after one the app quit in the middle of, and leaves nothing of that one behind', async () => {
  write('notes.md', 'first')
  const first = await snapshot('reply-1', null)
  const left = [`${copy.index}.lock`, `${copy.index}.a-nested-folder`]

  for (const file of left) fs.writeFileSync(file, '')

  write('notes.md', 'second')
  const second = await snapshot('reply-2', first)

  expect(await contentAt(second, 'notes.md')).toBe('second')
  expect(left.filter(file => fs.existsSync(file))).toEqual([])
})

it('puts the store, its index and nothing of git’s in the folder the AI works in', async () => {
  write('notes.md', 'first')
  await snapshot('reply-1', null)

  expect(fs.readdirSync(copy.folder)).toEqual(['notes.md'])
  expect(storeExists(copy.store)).toBe(true)
  expect(fs.existsSync(copy.index)).toBe(true)
})

it('leaves out the default excludes and what the folder’s own .gitignore files name, at any depth, in a folder that is a git repository of its own too', async () => {
  write('notes.md', 'kept')
  write('node_modules/left-pad/index.js', 'module.exports = 1')
  write('app/.venv/bin/python', '#!')
  write('app/dist/out.js', '1')
  write('.gitignore', '*.log\ncache/\n')
  write('debug.log', 'noise')
  write('app/.gitignore', 'secret.txt\n')
  write('app/secret.txt', 'hush')
  write('app/main.py', 'print(1)')
  write('vendor/lib/index.js', 'theirs')
  write('vendor/lib/trace.log', 'noise')
  write('vendor/lib/cache/entry', 'noise')
  await ownRepository('vendor/lib', {commit: true})

  expect(await filesIn(await snapshot('reply-1', null))).toEqual([
    '.gitignore',
    'app/.gitignore',
    'app/main.py',
    'notes.md',
    'vendor/lib/index.js',
  ])
})

function hostileHome() {
  const home = path.join(root, 'home')
  const hooks = path.join(home, 'hooks')
  const bin = path.join(home, 'bin')
  const ran = path.join(root, 'hook-ran')
  const pathRan = path.join(root, 'path-git-ran')
  fs.mkdirSync(hooks, {recursive: true})
  fs.mkdirSync(bin)
  fs.writeFileSync(
    path.join(bin, 'git'),
    `#!/bin/sh\necho ran > "${pathRan}"\n`,
    {
      mode: 0o755,
    }
  )
  fs.writeFileSync(path.join(bin, 'git.cmd'), `@echo ran > "${pathRan}"\r\n`)
  fs.writeFileSync(path.join(home, 'ignore'), '*.md\n')
  fs.writeFileSync(
    path.join(home, '.gitconfig'),
    `[core]\n\thooksPath = ${hooks}\n\texcludesFile = ${path.join(home, 'ignore')}\n\tfsmonitor = ${path.join(hooks, 'reference-transaction')}\n`
  )
  fs.writeFileSync(
    path.join(hooks, 'reference-transaction'),
    `#!/bin/sh\necho ran > "${ran}"\n`,
    {mode: 0o755}
  )

  return {home, ran, pathRan, bin, hooks}
}

it('reads no global or system config, takes no git variable from the app’s own environment, runs no hook, the store’s own included, and runs no git from PATH', async () => {
  const {home, ran, pathRan, bin, hooks} = hostileHome()

  const pathName =
    Object.keys(process.env).find(name => name.toUpperCase() === 'PATH') ??
    'PATH'

  git = createGit(inject('gitProgram'), {
    ...process.env,
    [pathName]: `${bin}${path.delimiter}${process.env[pathName] ?? ''}`,
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: path.join(home, '.config'),
    GIT_CONFIG_GLOBAL: path.join(home, '.gitconfig'),
    GIT_OBJECT_DIRECTORY: path.join(root, 'elsewhere'),
  })

  write('notes.md', 'first')
  const first = await snapshot('reply-1', null)

  fs.cpSync(hooks, path.join(copy.store, 'hooks'), {recursive: true})
  write('notes.md', 'second')
  write('vendor/lib/readme.md', 'theirs')
  await ownRepository('vendor/lib', {commit: true})
  const second = await snapshot('reply-2', first)

  const changed = await changedFiles(git, copy.store, [
    {turnId: 'reply-2', from: first, to: second},
  ])

  expect(changed.get('reply-2')).toEqual([
    {path: 'notes.md', change: 'edited', size: 6},
    {path: 'vendor/lib/readme.md', change: 'created', size: 6},
  ])
  expect(fs.existsSync(ran)).toBe(false)
  expect(fs.existsSync(path.join(root, 'elsewhere'))).toBe(false)
  expect(fs.existsSync(pathRan)).toBe(false)
})

const LARGE = 100 * 1024 * 1024

/** Sparse, so a test writes one in a moment. */
function writeLarge(name: string, start: string) {
  const file = path.join(copy.folder, name)
  fs.mkdirSync(path.dirname(file), {recursive: true})
  fs.writeFileSync(file, start)
  fs.truncateSync(file, LARGE)
}

function hashOf(file: string) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

async function storedSizeOf(commit: string, name: string) {
  const size = await git({store: copy.store}, [
    'cat-file',
    '-s',
    `${commit}:${name}`,
  ])

  return Number(size)
}

function emptyFolder(name: string): VersionedFolder {
  const folder = path.join(root, name)
  fs.mkdirSync(folder)

  return {store: copy.store, folder, index: path.join(root, `${name}-index`)}
}

describe('a file of 100 MB or more', () => {
  it('keeps every version in the Tree’s large-file folder by hash, with only a pointer in each Snapshot, and lists it at its own size', async () => {
    writeLarge('media/clip.mp4', 'first')
    write('notes.md', 'small')
    const firstHash = hashOf(path.join(copy.folder, 'media/clip.mp4'))
    const first = await snapshot('reply-1', null)

    writeLarge('media/clip.mp4', 'second')
    const secondHash = hashOf(path.join(copy.folder, 'media/clip.mp4'))
    const second = await snapshot('reply-2', first)

    expect(await storedSizeOf(first, 'media/clip.mp4')).toBeLessThan(1024)
    expect(await storedSizeOf(second, 'notes.md')).toBe(5)
    expect(await storedSizeOf(second, 'media/clip.mp4')).toBeLessThan(1024)

    const kept = path.join(root, 'store.large-files')

    expect(fs.readdirSync(kept).toSorted()).toEqual(
      [firstHash, secondHash].toSorted()
    )
    expect(hashOf(path.join(kept, firstHash))).toBe(firstHash)

    const changed = await changedFiles(git, copy.store, [
      {turnId: 'reply-1', from: null, to: first},
      {turnId: 'reply-2', from: first, to: second},
    ])

    expect(changed.get('reply-1')).toEqual([
      {path: 'media/clip.mp4', change: 'created', size: LARGE},
      {path: 'notes.md', change: 'created', size: 5},
    ])
    expect(changed.get('reply-2')).toEqual([
      {path: 'media/clip.mp4', change: 'edited', size: LARGE},
    ])
  })

  it('gives a Reply that left it alone its parent’s Snapshot, and keeps it as a small file once it shrinks', async () => {
    writeLarge('clip.mp4', 'first')
    const first = await snapshot('reply-1', null)

    expect(await snapshot('reply-2', first)).toBe(first)

    write('clip.mp4', 'small now')
    const third = await snapshot('reply-3', first)

    expect(await contentAt(third, 'clip.mp4')).toBe('small now')
  })

  it('fills a folder with each version as a file of its own, never a link to the one kept, and swaps a folder to another version', async () => {
    writeLarge('clip.mp4', 'first')
    const firstHash = hashOf(path.join(copy.folder, 'clip.mp4'))
    const first = await snapshot('reply-1', null)

    writeLarge('clip.mp4', 'second')
    const secondHash = hashOf(path.join(copy.folder, 'clip.mp4'))
    const second = await snapshot('reply-2', first)

    const other = emptyFolder('other')
    await checkOut(git, other, first)
    const placed = path.join(other.folder, 'clip.mp4')

    expect(hashOf(placed)).toBe(firstHash)
    expect(fs.lstatSync(placed).isFile()).toBe(true)
    expect(fs.statSync(placed).nlink).toBe(1)

    await switchTo(git, other, second)

    expect(hashOf(placed)).toBe(secondHash)

    fs.appendFileSync(placed, 'edited where it was placed')
    await switchTo(git, other, first)

    expect(hashOf(placed)).toBe(firstHash)
  })
})
