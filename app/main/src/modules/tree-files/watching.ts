import fs from 'node:fs'
import path from 'node:path'

import {DEFAULT_EXCLUDES} from './store'

const SETTLE_MS = 250

/** The user's own `.git` changes with every `git status`, and no file with it. */
const UNWATCHED = new Set([
  '.git',
  ...DEFAULT_EXCLUDES.map(entry => entry.replace(/\/$/u, '')),
])

function unwatched(name: string | null) {
  return name?.split(path.sep).some(part => UNWATCHED.has(part)) === true
}

export interface FolderWatcher {
  close: () => void
  on: (event: 'error', listener: () => void) => void
}

/** Throws at once on a folder that is gone, or on Linux's watch limits. */
export type WatchFolder = (
  folder: string,
  changed: (name: string | null) => void
) => FolderWatcher

function watchRecursive(
  folder: string,
  changed: (name: string | null) => void
): FolderWatcher {
  return fs.watch(folder, {recursive: true}, (_event, name) => {
    changed(name)
  })
}

interface Watched {
  treeId: string
  folder: string
  watcher: FolderWatcher
  stopTimer: () => void
}

/**
 * At most one watched folder, only to keep the UI live: a watcher that fails
 * closes, and Snapshots never rely on it.
 */
export function createWatching(
  changed: (treeId: string) => void,
  watchFolder: WatchFolder = watchRecursive
) {
  let watched: Watched | null = null

  function stop() {
    if (!watched) return

    watched.stopTimer()
    watched.watcher.close()
    watched = null
  }

  function start(treeId: string, folder: string) {
    let timer: NodeJS.Timeout | undefined

    const watcher = watchFolder(folder, name => {
      if (unwatched(name)) return

      clearTimeout(timer)
      timer = setTimeout(() => {
        changed(treeId)
      }, SETTLE_MS)
    })

    const entry: Watched = {
      treeId,
      folder,
      watcher,
      stopTimer: () => {
        clearTimeout(timer)
      },
    }

    watcher.on('error', () => {
      if (watched === entry) stop()
    })

    watched = entry
  }

  /** Stops watching any other folder. */
  function watch(treeId: string, folder: string) {
    if (watched?.treeId === treeId && watched.folder === folder) return

    stop()

    try {
      start(treeId, folder)
    } catch {
      // The file tree stays as last listed.
    }
  }

  /** After the Working copy's folder was removed. */
  function forget(folder: string) {
    if (watched?.folder === folder) stop()
  }

  return {watch, stop, forget}
}
