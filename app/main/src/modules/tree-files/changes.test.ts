import type {VersionedFolder} from './store'

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, expect, inject, it} from 'vitest'

import {changedFiles} from './changes'
import {createGit} from './git'
import {takeSnapshot} from './store'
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

const LARGE = 100 * 1024 * 1024

/** Sparse, so a test writes one in a moment. */
function writeLarge(name: string, start: string) {
  const file = path.join(copy.folder, name)
  fs.mkdirSync(path.dirname(file), {recursive: true})
  fs.writeFileSync(file, start)
  fs.truncateSync(file, LARGE)
}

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

it('lists a file of 100 MB or more at its own size', async () => {
  writeLarge('media/clip.mp4', 'first')
  write('notes.md', 'small')
  const first = await snapshot('reply-1', null)

  writeLarge('media/clip.mp4', 'second')
  const second = await snapshot('reply-2', first)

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
