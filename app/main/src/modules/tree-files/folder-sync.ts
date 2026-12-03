import type {Database} from '#modules/database/main'

import {schema} from '#modules/database/main'
import {and, eq} from 'drizzle-orm'

import {errorOf} from './failures'
import {
  endsThread,
  folderOrRefuse,
  linkedFolderIn,
  linkedRow,
  writingIn,
} from './folder-rows'

const {trees} = schema

interface FolderSyncDeps {
  db: Database
  queue: <T>(treeId: string, work: () => Promise<T>) => Promise<T>
  report: (error: Error) => void
  /** After sync moves the folder to another Thread, or fails to. */
  onFolderChanged: (treeId: string) => void
  /** Runs in the Tree's queue; false when the Thread already is in the folder. */
  putIn: (treeId: string, replyId: string) => Promise<boolean>
}

/**
 * "Keep the folder in sync with the selected Thread": the folder follows the
 * Thread the Files section shows, and the Tree says why when it couldn't.
 */
export function createFolderSync({
  db,
  queue,
  report,
  onFolderChanged,
  putIn,
}: FolderSyncDeps) {
  /** The Reply the Files section shows last, for each Tree. */
  const wanted = new Map<string, string>()

  /**
   * Viewing an earlier Turn never touches the folder, and only a Put the user
   * confirmed replaces the files of a folder no Thread is in.
   */
  function follows(treeId: string, replyId: string) {
    const threadInFolder = linkedRow(db, treeId)?.headReplyId ?? null

    return (
      wanted.get(treeId) === replyId &&
      linkedFolderIn(db, treeId)?.sync === true &&
      threadInFolder !== null &&
      threadInFolder !== replyId &&
      !writingIn(db, treeId) &&
      endsThread(db, treeId, replyId)
    )
  }

  /** Only while sync is on: turning it off clears the failure. */
  function noteFailure(treeId: string, replyId: string, failure: Error) {
    const noted = db
      .update(trees)
      .set({folderSyncFailure: {replyId, message: failure.message}})
      .where(and(eq(trees.id, treeId), eq(trees.syncFolder, true)))
      .returning({id: trees.id})
      .get()

    if (noted) onFolderChanged(treeId)
  }

  async function follow(treeId: string, replyId: string) {
    try {
      const moved = await queue(treeId, async () =>
        follows(treeId, replyId) ? putIn(treeId, replyId) : false
      )

      if (moved) onFolderChanged(treeId)
    } catch (error) {
      const failure = errorOf(error)
      report(failure)
      noteFailure(treeId, replyId, failure)
    }
  }

  /** Waits while a Reply is written in the Tree; `replyFinished` goes on. */
  function catchUp(treeId: string) {
    const replyId = wanted.get(treeId)

    if (replyId === undefined || !follows(treeId, replyId)) return

    void follow(treeId, replyId)
  }

  return {
    setFolderSync: (treeId: string, sync: boolean) => {
      folderOrRefuse(db, treeId)
      db.update(trees)
        .set(
          sync
            ? {syncFolder: true}
            : {syncFolder: false, folderSyncFailure: null}
        )
        .where(eq(trees.id, treeId))
        .run()

      if (sync) catchUp(treeId)
    },

    /** The Reply the file tree shows, which sync follows. */
    shown: (shown: {treeId: string; replyId: string} | null) => {
      if (!shown) return

      wanted.set(shown.treeId, shown.replyId)
      catchUp(shown.treeId)
    },

    replyFinished: (treeId: string) => {
      catchUp(treeId)
    },

    stopped: (treeId: string) => {
      wanted.delete(treeId)
    },
  }
}
