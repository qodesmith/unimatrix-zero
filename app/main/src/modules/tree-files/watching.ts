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

interface Watched {
  folder: string
  watcher: fs.FSWatcher
  stopTimer: () => void
}

/**
 * One watched Working copy per Tree, only to keep the UI live: a watcher that
 * fails closes, and Snapshots never rely on it.
 */
export function createWatching(changed: (treeId: string) => void) {
  const watched = new Map<string, Watched>()

  function stop(treeId: string) {
    const entry = watched.get(treeId)

    if (!entry) return

    entry.stopTimer()
    entry.watcher.close()
    watched.delete(treeId)
  }

  function start(treeId: string, folder: string) {
    let timer: NodeJS.Timeout | undefined

    // Throws at once on a folder that is gone, or on Linux's watch limits.
    const watcher = fs.watch(folder, {recursive: true}, (_event, name) => {
      if (unwatched(name)) return

      clearTimeout(timer)
      timer = setTimeout(() => {
        changed(treeId)
      }, SETTLE_MS)
    })

    const entry: Watched = {
      folder,
      watcher,
      stopTimer: () => {
        clearTimeout(timer)
      },
    }

    watcher.on('error', () => {
      if (watched.get(treeId) === entry) stop(treeId)
    })

    watched.set(treeId, entry)
  }

  /** Replaces the folder watched for the Tree. */
  function watch(treeId: string, folder: string) {
    if (watched.get(treeId)?.folder === folder) return

    stop(treeId)

    try {
      start(treeId, folder)
    } catch {
      // The file tree stays as last listed.
    }
  }

  /** After the Working copy's folder was removed. */
  function forget(folder: string) {
    for (const [treeId, entry] of watched) {
      if (entry.folder === folder) stop(treeId)
    }
  }

  function stopAll() {
    for (const treeId of watched.keys()) stop(treeId)
  }

  return {watch, stop, forget, stopAll}
}
