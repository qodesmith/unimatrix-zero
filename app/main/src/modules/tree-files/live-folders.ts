import type {Database} from '#modules/database/main'
import type {Git} from './git'
import type {VersionedFolder} from './store'
import type {WatchFolder} from './watching'
import type {WorkingCopyRow} from './working-copies'
import type {AppEvent} from '@uz/contract/events'

import fs from 'node:fs'

import {errorOf} from './failures'
import {isEmpty} from './folder'
import {folderTree, storeExists} from './store'
import {createWatching} from './watching'
import {holding} from './working-copies'

interface LiveFoldersDeps {
  db: Database
  git: Git
  queue: <T>(treeId: string, work: () => Promise<T>) => Promise<T>
  versioned: (row: WorkingCopyRow) => VersionedFolder
  publish: (event: AppEvent) => void
  report: (error: Error) => void
  watchFolder: WatchFolder | undefined
}

export interface ShownReply {
  treeId: string
  replyId: string
}

/**
 * A leaf Reply's folder as it is now, watched while the file tree shows that
 * Reply.
 */
export function createLiveFolders({
  db,
  git,
  queue,
  versioned,
  publish,
  report,
  watchFolder,
}: LiveFoldersDeps) {
  const watching = createWatching(treeId => {
    publish({type: 'FOLDER_CHANGED', treeId})
  }, watchFolder)

  let shown: ShownReply | null = null

  function isShown(treeId: string, replyId: string) {
    return shown?.treeId === treeId && shown.replyId === replyId
  }

  /** Null unless a Working copy holds the Reply at its leaf, on disk. */
  function leafCopy(treeId: string, replyId: string) {
    const row = holding(db, treeId, replyId)

    if (!row?.filled || (row.linked && !fs.existsSync(row.folder))) {
      return null
    }

    return versioned(row)
  }

  /** Null when no file tree shows. */
  function show(next: ShownReply | null) {
    if (next && isShown(next.treeId, next.replyId)) return

    shown = next
    watching.stop()

    if (!next) return

    queue(next.treeId, async () => {
      if (!isShown(next.treeId, next.replyId)) return

      const copy = leafCopy(next.treeId, next.replyId)

      if (copy) watching.watch(next.treeId, copy.folder)
    }).catch(caught => {
      report(errorOf(caught))
    })
  }

  /**
   * Taken in the Tree's queue, so never while a Snapshot stages the same
   * index. One that fails is reported, and the files are listed as last saved.
   * Starts watching the folder while the file tree shows the Reply.
   */
  async function folderNow(treeId: string, replyId: string) {
    return queue(treeId, async () => {
      const copy = leafCopy(treeId, replyId)

      if (!copy) return null

      if (isShown(treeId, replyId)) watching.watch(treeId, copy.folder)

      if (!storeExists(copy.store) && isEmpty(copy.folder)) return null

      try {
        return await folderTree(git, copy)
      } catch (error) {
        report(errorOf(error))

        return null
      }
    })
  }

  return {
    show,
    folderNow,
    forgetFolder: watching.forget,
    treeDeleted: (treeId: string) => {
      if (shown?.treeId === treeId) show(null)
    },
    stopWatching: () => {
      show(null)
    },
  }
}
