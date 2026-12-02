import type {Database} from '#modules/database/main'
import type {Desktop} from './desktop'
import type {Git} from './git'
import type {WorkingCopyNotes} from './section'
import type {VersionedFolder} from './store'
import type {WatchFolder} from './watching'
import type {Claim, WorkingCopyRow, Writer} from './working-copies'
import type {AppEvent} from '@uz/contract/events'
import type {ChangedFile, Reply} from '@uz/contract/turns'

import {schema} from '#modules/database/main'
import {and, eq, isNull, ne} from 'drizzle-orm'
import fs from 'node:fs'

import {GitMissingError, errorOf} from './failures'
import {createSnapshotFiles} from './files'
import {createFilling} from './filling'
import {
  folderOf,
  indexIn,
  isEmpty,
  removeWorkingCopy,
  storeOfTree,
} from './folder'
import {createGit, createGitBlobs} from './git'
import {createLinking} from './linking'
import {createLiveFolders} from './live-folders'
import {notesOf} from './notes'
import {createTreeQueue} from './queue'
import {
  changesFrom,
  missesSnapshot,
  snapshotPairs,
  snapshotRows,
} from './snapshot-rows'
import {changedFiles, storeExists, takeSnapshot} from './store'
import {createUserEdits} from './user-edits'
import {
  claimWorkingCopy as claimRows,
  holding,
  linkedFolderOf,
  linkedHead,
  removeHeadless,
} from './working-copies'

export type {Desktop} from './desktop'

export type {Claim} from './working-copies'

export {clearCopies} from './location'

export {withAppSections} from './section'

export {storesFolderOf, treesFolderOf, workingCopiesFolderOf} from './folder'

const {replies} = schema

const MOVED_WHILE_WAITING =
  'The Tree’s files moved while this Reply waited for them. Retry to try again.'

function folderGone(folder: string) {
  return `The folder ${folder} is gone. Put it back, then Retry.`
}

export interface TreeFilesDeps {
  db: Database
  userData: string
  tempDir: string
  desktop: Desktop
  publish: (event: AppEvent) => void
  onFailure: (error: Error) => void
  gitProgram: () => string | null
  onWaitingForGit: () => void
  /** Watches a folder recursively, by default with `fs.watch`. */
  watchFolder?: WatchFolder
}

/** What a Reply is sent once its Working copy is ready. */
export interface ReadyWorkingCopy {
  notes: WorkingCopyNotes
  /** The Prompt's User edit, recorded as it was sent. */
  userEdits: ChangedFile[]
}

/** Where a Reply runs, and what its files section says once it may start. */
export interface ClaimedWorkingCopy {
  id: string
  folder: string
  /**
   * Rejects, with a message for the user, when the folder could not be
   * filled; a value when nothing waits.
   */
  ready: Promise<ReadyWorkingCopy> | ReadyWorkingCopy
}

export type TreeFiles = ReturnType<typeof createTreeFiles>

/** The store of Snapshots beside the Working copies is never named to the AI. */
export function createTreeFiles({
  db,
  userData,
  tempDir,
  desktop,
  publish,
  onFailure,
  gitProgram,
  onWaitingForGit,
  watchFolder,
}: TreeFilesDeps) {
  function program() {
    const found = gitProgram()

    if (!found) throw new GitMissingError()

    return found
  }

  async function git(...call: Parameters<Git>) {
    return createGit(program(), process.env)(...call)
  }

  function report(error: Error) {
    if (error instanceof GitMissingError) onWaitingForGit()
    else onFailure(error)
  }

  const {queue, running} = createTreeQueue()

  function storeOf(treeId: string) {
    return storeOfTree(userData, treeId)
  }

  function indexOf(treeId: string, id: string) {
    return indexIn(storeOf(treeId), id)
  }

  function versioned(row: WorkingCopyRow): VersionedFolder {
    return {
      store: storeOf(row.treeId),
      folder: folderOf(userData, row),
      index: indexOf(row.treeId, row.id),
      excludesFrom: linkedFolderOf(db, row.treeId),
    }
  }

  const {userEditsBefore, userEditsOf} = createUserEdits({
    db,
    git,
    queue,
    versioned,
    publish,
    report,
  })

  const live = createLiveFolders({
    db,
    git,
    queue,
    versioned,
    publish,
    report,
    watchFolder,
  })

  const {fillReporting} = createFilling({
    db,
    userData,
    desktop,
    git,
    queue,
    report,
    versioned,
  })

  /** A Retry already running writes its own once it finishes. */
  function save(
    replyId: string,
    saved: Pick<typeof replies.$inferInsert, 'snapshotCommit' | 'noSnapshot'>
  ) {
    return db
      .update(replies)
      .set(saved)
      .where(and(eq(replies.id, replyId), ne(replies.status, 'streaming')))
      .returning({id: replies.id})
      .get()
  }

  /**
   * Only the Working copy that held the Reply's files when the Snapshot was
   * queued can save them: a Reply that runs there next waits for the queue.
   * One whose fill failed holds only part of them, and a Linked folder that
   * is gone holds none.
   */
  async function snapshot(
    treeId: string,
    replyId: string,
    row: WorkingCopyRow | null
  ) {
    if (!row?.filled || (row.linked && !fs.existsSync(row.folder))) {
      save(replyId, {noSnapshot: 'failed'})

      return
    }

    const copy = versioned(row)

    if (!storeExists(copy.store) && isEmpty(copy.folder)) {
      save(replyId, {noSnapshot: 'no-files'})

      return
    }

    const parent = changesFrom(snapshotRows(db, treeId))(replyId)
    const commit = await takeSnapshot(git, copy, {replyId, parent})
    const saved = save(replyId, {snapshotCommit: commit, noSnapshot: null})

    if (!saved || commit === parent) return

    const changed = await changedFiles(git, copy.store, [
      {turnId: replyId, from: parent, to: commit},
    ])

    const files = changed.get(replyId)

    if (files) publish({type: 'FILES_CHANGED', treeId, replyId, files})
  }

  /** A Snapshot that fails never fails the Reply or the Turns it belongs to. */
  async function snapshotReporting(
    treeId: string,
    replyId: string,
    row: WorkingCopyRow | null
  ) {
    try {
      await snapshot(treeId, replyId, row)
    } catch (error) {
      db.update(replies)
        .set({noSnapshot: 'failed'})
        .where(
          and(
            eq(replies.id, replyId),
            ne(replies.status, 'streaming'),
            isNull(replies.snapshotCommit)
          )
        )
        .run()

      report(errorOf(error))
    }
  }

  /**
   * Settles once the Tree has no Snapshot in progress, first taking the
   * parent Reply's if it misses one. Never rejects.
   */
  function snapshotsBefore(
    row: WorkingCopyRow,
    parentReplyId: string | null
  ): Promise<void> | null {
    const {treeId} = row

    if (parentReplyId !== null && missesSnapshot(db, parentReplyId)) {
      return queue(treeId, async () => {
        if (missesSnapshot(db, parentReplyId)) {
          await snapshotReporting(treeId, parentReplyId, row)
        }
      })
    }

    return running(treeId)
  }

  function readyIn(row: WorkingCopyRow, replyId: string): ReadyWorkingCopy {
    return {notes: notesOf(db, userData, row), userEdits: userEditsOf(replyId)}
  }

  /**
   * A reused Working copy waits for the Tree's Snapshots, and then for the
   * one of what the user changed by hand; the Tree's first starts empty. A
   * "Work in a folder…" that fails while the Reply waits takes the copy back
   * from it.
   */
  function readyToReuse(
    row: WorkingCopyRow,
    claim: Claim,
    afterReply: string | null
  ): Promise<ReadyWorkingCopy> | ReadyWorkingCopy {
    const before = snapshotsBefore(row, claim.parentReplyId)

    const waiting =
      afterReply === null ? before : userEditsBefore(row, claim, afterReply)

    if (!waiting) return readyIn(row, claim.replyId)

    return waiting.then(() => {
      if (holding(db, claim.treeId, claim.replyId)?.id !== row.id) {
        throw new Error(MOVED_WHILE_WAITING)
      }

      return readyIn(row, claim.replyId)
    })
  }

  /**
   * Its folders go once the rows are saved. A folder that can't be removed
   * only takes up space.
   */
  function removeGone(tx: Writer, treeId: string) {
    const gone = removeHeadless(tx, treeId)

    setImmediate(() => {
      for (const row of gone) {
        fs.rmSync(indexOf(treeId, row.id), {force: true})
        live.forgetFolder(folderOf(userData, row))

        // The user's own folder stays as it is.
        if (row.linked) continue

        removeWorkingCopy(userData, row.folder).catch(caught => {
          report(errorOf(caught))
        })
      }
    })
  }

  /**
   * A fill that failed or was cut off is started again from an empty folder.
   * A Linked folder that is gone stays gone.
   */
  function claimIn(tx: Writer, claim: Claim) {
    const {row, afterReply} = claimRows(tx, userData, claim)
    const folder = folderOf(userData, row)

    removeGone(tx, claim.treeId)

    if (row.linked) {
      return {row, folder, afterReply, gone: !fs.existsSync(folder)}
    }

    if (!row.filled) fs.rmSync(folder, {recursive: true, force: true})

    fs.mkdirSync(folder, {recursive: true, mode: 0o700})

    return {row, folder, afterReply, gone: false}
  }

  /** Null once no Working copy holds the Reply, or until its copy is filled. */
  function folderOfReply(treeId: string, replyId: string) {
    const row = holding(db, treeId, replyId)

    return row?.filled ? folderOf(userData, row) : null
  }

  /**
   * A Thread goes on in its own Working copy; a new Branch, a Retry whose
   * copy moved on and the Tree's first Prompt get a new one. Call it once the
   * Reply is saved, before it starts.
   */
  function claimWorkingCopy(claim: Claim, tx?: Writer): ClaimedWorkingCopy {
    const {row, folder, afterReply, gone} = tx
      ? claimIn(tx, claim)
      : db.transaction(own => claimIn(own, claim))

    if (gone) {
      return {
        id: row.id,
        folder,
        ready: Promise.reject(new Error(folderGone(folder))),
      }
    }

    const ready = row.filled
      ? readyToReuse(row, claim, afterReply)
      : fillReporting(row, claim).then(notes => ({
          notes,
          userEdits: userEditsOf(claim.replyId),
        }))

    return {id: row.id, folder, ready}
  }

  /** After Turns are deleted: their Working copies go with their leaves. */
  function repliesDeleted(treeId: string) {
    removeGone(db, treeId)
  }

  const files = createSnapshotFiles({
    db,
    git,
    blobs: () => createGitBlobs(program(), process.env),
    storeOf,
    folderOfReply,
    folderNow: live.folderNow,
    settled: async treeId => running(treeId) ?? undefined,
    changesCountFrom: (treeId, replyId) =>
      changesFrom(snapshotRows(db, treeId))(replyId),
    linkedHead: (treeId, replyId) => linkedHead(db, treeId, replyId),
    tempDir,
    desktop,
  })

  const {workInFolder} = createLinking({
    db,
    userData,
    desktop,
    program,
    queue,
    report: caught => report(errorOf(caught)),
  })

  return {
    ...files,
    folderOfReply,
    workInFolder,
    claimWorkingCopy,
    repliesDeleted,

    showFiles: live.show,
    treeDeleted: live.treeDeleted,
    stopWatching: live.stopWatching,

    async replyFinished({treeId, replyId}: {treeId: string; replyId: string}) {
      const row = holding(db, treeId, replyId)

      return queue(treeId, async () => snapshotReporting(treeId, replyId, row))
    },

    /**
     * Run at launch, after streaming Replies are marked interrupted and before
     * any Reply writes into a folder. Never rejects.
     */
    async takeMissedSnapshots() {
      const missed = db
        .select({treeId: replies.treeId, replyId: replies.id})
        .from(replies)
        .where(
          and(
            ne(replies.status, 'streaming'),
            isNull(replies.snapshotCommit),
            isNull(replies.noSnapshot)
          )
        )
        .orderBy(replies.createdAt)
        .all()

      await Promise.all(
        missed.map(async ({treeId, replyId}) => {
          const row = holding(db, treeId, replyId)

          return queue(treeId, async () =>
            snapshotReporting(treeId, replyId, row)
          )
        })
      )
    },

    async withChangedFiles(treeId: string, listed: Reply[]): Promise<Reply[]> {
      await running(treeId)

      const store = storeOf(treeId)

      if (!storeExists(store)) return listed

      const pairs = snapshotPairs(snapshotRows(db, treeId))

      try {
        const changed = await changedFiles(git, store, pairs)

        return listed.map(reply => ({
          ...reply,
          files: changed.get(reply.id) ?? [],
        }))
      } catch (error) {
        report(errorOf(error))

        return listed
      }
    },
  }
}
