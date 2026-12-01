import type {Database} from '#modules/database/main'
import type {Git} from './git'
import type {VersionedFolder} from './store'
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
}

/** A leaf Reply's folder as it is now, watched while the file tree shows it. */
export function createLiveFolders({
  db,
  git,
  queue,
  versioned,
  publish,
  report,
}: LiveFoldersDeps) {
  const watching = createWatching(treeId => {
    publish({type: 'FOLDER_CHANGED', treeId})
  })

  /**
   * Taken in the Tree's queue, so never while a Snapshot stages the same
   * index. One that fails is reported, and the files are listed as last saved.
   */
  async function folderNow(treeId: string, replyId: string) {
    return queue(treeId, async () => {
      const row = holding(db, treeId, replyId)

      if (!row?.filled || (row.linked && !fs.existsSync(row.folder))) {
        return null
      }

      const copy = versioned(row)
      watching.watch(treeId, copy.folder)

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
    folderNow,
    forgetFolder: watching.forget,
    treeDeleted: watching.stop,
    stopWatching: watching.stopAll,
  }
}
