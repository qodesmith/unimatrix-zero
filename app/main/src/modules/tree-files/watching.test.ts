import type {FolderWatcher} from './watching'

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {DEFAULT_EXCLUDES} from './store'
import {removeFolder} from './test-cleanup'
import {createWatching} from './watching'

interface FakeWatcher {
  folder: string
  changed: (name: string | null) => void
  closed: boolean
}

let watchers: FakeWatcher[]
let called: string[]

function fakeWatch(
  folder: string,
  changed: (name: string | null) => void
): FolderWatcher {
  const watcher: FakeWatcher = {folder, changed, closed: false}

  watchers.push(watcher)

  return {
    close: () => {
      watcher.closed = true
    },
    on: () => undefined,
  }
}

function open() {
  return watchers.filter(watcher => !watcher.closed).map(({folder}) => folder)
}

function change(name: string) {
  for (const watcher of watchers) {
    if (!watcher.closed) watcher.changed(name)
  }
}

function watching() {
  return createWatching(treeId => called.push(treeId), fakeWatch)
}

beforeEach(() => {
  watchers = []
  called = []
})

afterEach(() => {
  vi.useRealTimers()
})

describe('watching a folder', () => {
  it('says the folder changed after a real write in it', async () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-watching-'))
    const real = createWatching(treeId => called.push(treeId))

    try {
      real.watch('tree', folder)
      fs.writeFileSync(path.join(folder, 'a.txt'), 'one')

      await expect.poll(() => called).toContain('tree')
    } finally {
      real.stop()
      removeFolder(folder)
    }
  })

  it('says so once a burst of changes settles, and never for one under .git or a default exclude', () => {
    vi.useFakeTimers()
    const watched = watching()
    watched.watch('tree', '/folder')

    change(path.join('.git', 'index'))

    for (const entry of DEFAULT_EXCLUDES) change(path.join(entry, 'a.txt'))
    vi.advanceTimersByTime(1000)

    expect(called).toEqual([])

    change('a.txt')
    vi.advanceTimersByTime(200)
    change('b.txt')
    vi.advanceTimersByTime(200)

    expect(called).toEqual([])

    vi.advanceTimersByTime(50)

    expect(called).toEqual(['tree'])
  })

  it('watches one folder at a time, and stops on the folder it forgets before its change settles', () => {
    vi.useFakeTimers()
    const watched = watching()
    watched.watch('first', '/one')
    watched.watch('second', '/two')

    expect(open()).toEqual(['/two'])

    watched.forget('/one')

    expect(open()).toEqual(['/two'])

    change('a.txt')
    watched.forget('/two')
    vi.advanceTimersByTime(1000)

    expect(open()).toEqual([])
    expect(called).toEqual([])
  })

  it('watches nothing when the folder can’t be watched', () => {
    const watched = createWatching(
      () => undefined,
      () => {
        throw new Error('ENOSPC')
      }
    )

    expect(() => {
      watched.watch('tree', '/gone')
    }).not.toThrow()
  })
})
