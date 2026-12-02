import fs from 'node:fs'
import path from 'node:path'

import {errorOf} from './failures'
import {DEFAULT_EXCLUDES} from './store'

const SETTLE_MS = 250

/** A folder that never stops changing still shows each change this soon. */
const MAX_WAIT_MS = 1000

/** The user's own `.git` changes with every `git status`, and no file with it. */
const UNWATCHED = new Set([
  '.git',
  ...DEFAULT_EXCLUDES.filter(entry => !entry.endsWith('/')),
])

/** Git matches these to a folder only. */
const UNWATCHED_FOLDERS = new Set(
  DEFAULT_EXCLUDES.filter(entry => entry.endsWith('/')).map(entry =>
    entry.slice(0, -1)
  )
)

function isFolder(folder: string, parts: readonly string[]) {
  const stats = fs.statSync(path.join(folder, ...parts), {
    throwIfNoEntry: false,
  })

  return stats?.isDirectory() ?? false
}

/** The watcher names a path with the platform's separator, git with a slash. */
function ignoring(folder: string, paths: ReadonlySet<string>) {
  return (name: string) => {
    const parts = name.split(/[\\/]/u)
    let prefix: string | null = null

    for (const [index, part] of parts.entries()) {
      prefix = prefix === null ? part : `${prefix}/${part}`

      if (UNWATCHED.has(part) || paths.has(prefix)) return true

      if (
        UNWATCHED_FOLDERS.has(part) &&
        (index < parts.length - 1 || isFolder(folder, parts))
      ) {
        return true
      }
    }

    return false
  }
}

/** Git names a folder with a trailing slash. */
function pathsOf(ignored: readonly string[]) {
  return new Set(ignored.map(entry => entry.replace(/\/$/u, '')))
}

function sameSet(one: ReadonlySet<string>, other: ReadonlySet<string>) {
  return one.size === other.size && [...one].every(entry => other.has(entry))
}

export interface FolderWatcher {
  close: () => void
  on: (event: 'error', listener: (error: Error) => void) => void
}

export interface FolderEvents {
  /**
   * On Linux a folder this ignores is never watched; elsewhere it only filters
   * events.
   */
  ignored: (name: string) => boolean
  changed: (name: string | null) => void
}

/** Throws at once on a folder that is gone, or on Linux's watch limits. */
export type WatchFolder = (
  folder: string,
  events: FolderEvents
) => FolderWatcher

function watchRecursive(
  folder: string,
  {ignored, changed}: FolderEvents
): FolderWatcher {
  return fs.watch(folder, {recursive: true, ignore: ignored}, (_e, name) => {
    changed(name)
  })
}

interface Watched {
  treeId: string
  folder: string
  ignored: ReadonlySet<string>
  watcher: FolderWatcher
  stopTimer: () => void
}

interface WatchingDeps {
  changed: (treeId: string) => void
  failed: (error: Error) => void
  watchFolder?: WatchFolder | undefined
}

function failure(error: Error) {
  return new Error(`Watching the folder failed: ${error.message}`)
}

/**
 * At most one watched folder, only to keep the UI live: a watcher that fails
 * closes, and Snapshots never rely on it.
 */
export function createWatching({
  changed,
  failed,
  watchFolder = watchRecursive,
}: WatchingDeps) {
  let watched: Watched | null = null

  /** Goes up with each change seen, and each time watching stops. */
  let changes = 0

  function stop() {
    if (!watched) return

    watched.stopTimer()
    watched.watcher.close()
    watched = null
    changes += 1
  }

  /** A settled change, at the latest `MAX_WAIT_MS` after the first. */
  function settling(treeId: string) {
    let timer: NodeJS.Timeout | undefined
    let deadline: number | null = null

    return {
      changedNow: () => {
        const now = Date.now()
        deadline ??= now + MAX_WAIT_MS

        clearTimeout(timer)
        timer = setTimeout(
          () => {
            deadline = null
            changed(treeId)
          },
          Math.min(SETTLE_MS, deadline - now)
        )
      },
      stopTimer: () => {
        clearTimeout(timer)
      },
    }
  }

  function start(treeId: string, folder: string, ignored: ReadonlySet<string>) {
    const {changedNow, stopTimer} = settling(treeId)
    const isIgnored = ignoring(folder, ignored)

    // Linux's watcher still reports a folder it watched before it was ignored.
    const watcher = watchFolder(folder, {
      ignored: isIgnored,
      changed: name => {
        if (name !== null && isIgnored(name)) return

        changes += 1
        changedNow()
      },
    })

    const entry: Watched = {treeId, folder, ignored, watcher, stopTimer}

    watcher.on('error', error => {
      if (watched !== entry) return

      stop()
      failed(failure(error))
    })

    watched = entry
  }

  function restart(
    treeId: string,
    folder: string,
    ignored: ReadonlySet<string>
  ) {
    stop()

    try {
      start(treeId, folder, ignored)
    } catch (caught) {
      failed(failure(errorOf(caught)))
    }
  }

  /** Stops watching any other folder. `ignored` lists what git ignores. */
  function watch(treeId: string, folder: string, ignored: readonly string[]) {
    if (watches(treeId, folder)) return

    restart(treeId, folder, pathsOf(ignored))
  }

  function watches(treeId: string, folder: string) {
    return watched?.treeId === treeId && watched.folder === folder
  }

  /** Watches again when what git ignores in the watched folder changed. */
  function ignore(treeId: string, folder: string, ignored: readonly string[]) {
    const paths = pathsOf(ignored)

    if (!watched || !watches(treeId, folder)) return

    if (sameSet(watched.ignored, paths)) return

    restart(treeId, folder, paths)
  }

  /** After the Working copy's folder was removed. */
  function forget(folder: string) {
    if (watched?.folder === folder) stop()
  }

  return {watch, ignore, watches, changes: () => changes, stop, forget}
}
