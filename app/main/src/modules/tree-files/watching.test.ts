import type {FolderEvents, FolderWatcher} from './watching'

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'

import {DEFAULT_EXCLUDES} from './store'
import {createWatching} from './watching'

interface FakeWatcher {
  folder: string
  ignored: (name: string) => boolean
  changed: (name: string | null) => void
  fail: (error: Error) => void
  closed: boolean
}

let watchers: FakeWatcher[]
let called: string[]
let failures: string[]

function fakeWatch(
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

function open() {
  return watchers.filter(watcher => !watcher.closed).map(({folder}) => folder)
}

function change(name: string) {
  for (const watcher of watchers) {
    if (!watcher.closed) watcher.changed(name)
  }
}

function watching(watchFolder = fakeWatch) {
  return createWatching({
    changed: treeId => called.push(treeId),
    failed: ({message}) => failures.push(message),
    watchFolder,
  })
}

beforeEach(() => {
  watchers = []
  called = []
  failures = []
})

afterEach(() => {
  vi.useRealTimers()
})

describe('watching a folder', () => {
  it('says so once a burst of changes settles, and never for one under .git or a default exclude', () => {
    vi.useFakeTimers()
    const watched = watching()
    watched.watch('tree', '/folder', [])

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

  it('says so within a second while changes never stop', () => {
    vi.useFakeTimers()
    const watched = watching()
    watched.watch('tree', '/folder', [])

    for (let tick = 0; tick < 9; tick += 1) {
      change('a.txt')
      vi.advanceTimersByTime(100)
    }

    expect(called).toEqual([])

    change('a.txt')
    vi.advanceTimersByTime(100)

    expect(called).toEqual(['tree'])
  })

  it('leaves out .git, a default exclude and what git ignores at any depth, with either separator, keeps a file named as a folder-only exclude, and watches again once what git ignores changed', () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-watching-'))
    onTestFinished(() => {
      fs.rmSync(folder, {recursive: true, force: true})
    })
    fs.mkdirSync(path.join(folder, 'node_modules'))
    fs.mkdirSync(path.join(folder, 'src', '.venv'), {recursive: true})
    fs.mkdirSync(path.join(folder, 'scripts'))
    fs.writeFileSync(path.join(folder, 'scripts', 'build'), '')
    const watched = watching()
    watched.watch('tree', folder, ['coverage/', 'logs/today.log'])
    const [first] = watchers

    expect(
      [
        '.git',
        path.join('.git', 'index'),
        'node_modules',
        'src/node_modules/a/b.js',
        'src\\.venv',
        'scripts/build',
        'coverage',
        'coverage\\lcov.info',
        'logs/today.log',
        'logs/yesterday.log',
        'src/coverage',
        'a.txt',
      ].filter(name => first?.ignored(name) === true)
    ).toEqual([
      '.git',
      path.join('.git', 'index'),
      'node_modules',
      'src/node_modules/a/b.js',
      'src\\.venv',
      'coverage',
      'coverage\\lcov.info',
      'logs/today.log',
    ])

    watched.ignore('other', folder, ['.turbo/'])
    watched.ignore('tree', folder, ['logs/today.log', 'coverage/'])

    expect(watchers).toHaveLength(1)

    watched.ignore('tree', folder, ['coverage/', 'logs/today.log', '.turbo/'])

    expect(open()).toEqual([folder])
    expect(first?.closed).toBe(true)
    expect(watchers[1]?.ignored('.turbo/cache')).toBe(true)
  })

  it('watches one folder at a time, and stops on the folder it forgets before its change settles', () => {
    vi.useFakeTimers()
    const watched = watching()
    watched.watch('first', '/one', [])
    watched.watch('second', '/two', [])

    expect(open()).toEqual(['/two'])

    watched.forget('/one')

    expect(open()).toEqual(['/two'])

    change('a.txt')
    watched.forget('/two')
    vi.advanceTimersByTime(1000)

    expect(open()).toEqual([])
    expect(called).toEqual([])
  })

  it('watches nothing and reports why when the folder can’t be watched, or its watcher fails', () => {
    const watched = watching(() => {
      throw new Error('ENOSPC')
    })

    expect(() => {
      watched.watch('tree', '/gone', [])
    }).not.toThrow()

    const failing = watching()
    failing.watch('tree', '/folder', [])
    watchers[0]?.fail(new Error('EMFILE'))

    expect(open()).toEqual([])
    expect(failures).toEqual([
      'Watching the folder failed: ENOSPC',
      'Watching the folder failed: EMFILE',
    ])
  })
})
