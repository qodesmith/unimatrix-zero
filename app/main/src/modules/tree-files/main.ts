import type {Database} from '#modules/database/main'
import type {Desktop} from './desktop'
import type {Git} from './git'
import type {WorkingCopyNotes} from './section'
import type {VersionedFolder} from './store'
import type {WatchFolder} from './watching'
import type {AfterReply, Claim, WorkingCopyRow, Writer} from './working-copies'
import type {AppEvent} from '@uz/contract/events'
import type {ChangedFile, Reply} from '@uz/contract/turns'

import {schema} from '#modules/database/main'
import {freeOn} from '#modules/disk-space/main'
import {and, isNull, ne} from 'drizzle-orm'
import fs from 'node:fs'

import {createBundling} from './bundle'
import {changedFiles} from './changes'
import {errorOf, GitMissingError} from './failures'
import {createSnapshotFiles} from './files'
import {createFilling} from './filling'
import {folderOf, indexIn, removeWorkingCopy, storeOfTree} from './folder'
import {FilesLeftAside, putBackAside} from './folder-replacing'
import {createFolderSwaps} from './folder-swaps'
import {createGit, createGitBlobs} from './git'
import {createLinking, MOST_LINKED_FILES} from './linking'
import {createLiveFolders} from './live-folders'
import {notesOf} from './notes'
import {createTreeQueue} from './queue'
import {createRemoval} from './removal'
import {createReplySnapshots} from './reply-snapshots'
import {createStoreRestore} from './restore-store'
import {
  changesFrom,
  missesSnapshot,
  snapshotPairs,
  snapshotRows,
} from './snapshot-rows'
import {createWorkingCopySpace} from './space'
import {storeExists} from './store'
import {createUserEdits} from './user-edits'
import {
  claimWorkingCopy as claimRows,
  holding,
  linkedFolderOf,
  linkedHead,
  newestReply,
  removeHeadless,
} from './working-copies'

export type {Desktop} from './desktop'

export type {Claim, PlannedClaim} from './working-copies'

export type {TurnIds} from './snapshot-refs'

export {workingCopiesOf} from './removal'

export {fileManagerOf} from './files'

export {clearCopies} from './location'

export {errorOf} from './failures'

export {FilesLeftAside} from './folder-replacing'

export {isLocked, onceUnlocked} from './locked'

export {withAppSections} from './section'

export {
  storesFolderOf,
  treeFoldersOf,
  treesFolderOf,
  workingCopiesFolderOf,
} from './folder'

export {newCopyFolder} from './folder-rows'

const {replies} = schema

const MOVED_WHILE_WAITING =
  'The Tree’s files moved while this Reply waited for them. Retry to try again.'

const FILES_ASIDE =
  'Some of this Tree’s files are out of place, because another program was using them. Close any program that may have them open, then try again.'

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
  watchFolder?: WatchFolder
  onFolderChanged?: (treeId: string) => void
  mostLinkedFiles?: number
  freeSpace?: (folder: string) => Promise<number>
}

export interface ReadyWorkingCopy {
  notes: WorkingCopyNotes
  userEdit: ChangedFile[]
}

export interface ClaimedWorkingCopy {
  id: string
  folder: string
  /** Rejects with a message for the user when the fill fails. */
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
  onFolderChanged = () => undefined,
  mostLinkedFiles = MOST_LINKED_FILES,
  freeSpace = freeOn,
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

  const {userEditBefore, userEditOf} = createUserEdits({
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

  const {snapshotReporting} = createReplySnapshots({
    db,
    git,
    versioned,
    publish,
    report,
  })

  /** Never rejects. */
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
    return {notes: notesOf(db, userData, row), userEdit: userEditOf(replyId)}
  }

  /** A failed "Work in a folder…" can take the copy back while Replies wait. */
  function readyToReuse(
    row: WorkingCopyRow,
    claim: Claim,
    afterReply: AfterReply | null
  ): Promise<ReadyWorkingCopy> | ReadyWorkingCopy {
    const before = snapshotsBefore(row, claim.parentReplyId)

    const waiting =
      afterReply === null ? before : userEditBefore(row, claim, afterReply)

    if (!waiting) return readyIn(row, claim.replyId)

    return waiting.then(() => {
      if (holding(db, claim.treeId, claim.replyId)?.id !== row.id) {
        throw new Error(MOVED_WHILE_WAITING)
      }

      return readyIn(row, claim.replyId)
    })
  }

  /** Folders go only after the rows are saved. */
  function removeGone(tx: Writer, treeId: string) {
    const gone = removeHeadless(tx, treeId)

    setImmediate(() => {
      for (const row of gone) {
        fs.rmSync(indexOf(treeId, row.id), {force: true})
        live.forgetFolder(folderOf(userData, row))

        if (row.linked) continue

        removeWorkingCopy(userData, row.folder).catch(caught => {
          report(errorOf(caught))
        })
      }
    })
  }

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

  function folderOfReply(treeId: string, replyId: string) {
    const row = holding(db, treeId, replyId)

    return row?.filled ? folderOf(userData, row) : null
  }

  function threadFolder(treeId: string, replyId: string | null) {
    const headReplyId = replyId ?? newestReply(db, treeId)

    const folder =
      headReplyId === null
        ? linkedFolderOf(db, treeId)
        : folderOfReply(treeId, headReplyId)

    return folder !== null && fs.existsSync(folder) ? folder : null
  }

  /**
   * A Reply started without them would save the Tree as if they were deleted,
   * and an Archive would leave them out.
   */
  function putFilesBack(treeId: string) {
    try {
      putBackAside(userData, treeId)
    } catch (error) {
      throw new FilesLeftAside(FILES_ASIDE, {cause: error})
    }
  }

  /** Call once the Reply is saved, before it starts. */
  function claimWorkingCopy(claim: Claim, tx?: Writer): ClaimedWorkingCopy {
    putFilesBack(claim.treeId)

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
      : fillReporting(row, claim).then(async notes => {
          if (row.handEdits !== null && afterReply !== null) {
            await userEditBefore(row, claim, afterReply)
          }

          return {notes, userEdit: userEditOf(claim.replyId)}
        })

    return {id: row.id, folder, ready}
  }

  const {lackingSpaceFor} = createWorkingCopySpace({
    db,
    userData,
    git,
    freeSpace,
    report,
  })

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

  const {workInFolder, moveFilesToFolder} = createLinking({
    db,
    userData,
    desktop,
    program,
    queue,
    report: caught => report(errorOf(caught)),
    mostFiles: mostLinkedFiles,
  })

  const swaps = createFolderSwaps({
    db,
    userData,
    git,
    queue,
    versioned,
    report,
    forgetFolder: folder => live.forgetFolder(folder),
    onFolderChanged,
    freeSpace,
  })

  const staging = new Set<string>()
  const removal = createRemoval({db, userData, git, queue, report, staging})

  return {
    ...files,
    ...removal,
    ...createBundling({git, putFilesBack, queue, storeOf}),
    ...createStoreRestore({
      userData,
      git,
      queue,
      forget: live.treeDeleted,
      staging,
      report,
    }),
    folderOfReply,
    threadFolder,
    workInFolder,
    moveFilesToFolder,
    putThreadInFolder: swaps.putThreadInFolder,
    stopWorkingInFolder: swaps.stopWorkingInFolder,
    setFolderSync: swaps.setFolderSync,
    claimWorkingCopy,
    lackingSpaceFor,
    repliesDeleted,

    showFiles(shown: Parameters<typeof live.show>[0]) {
      live.show(shown)
      swaps.shown(shown)
    },
    treeDeleted: live.treeDeleted,
    stopWatching: live.stopWatching,

    async replyFinished({treeId, replyId}: {treeId: string; replyId: string}) {
      const row = holding(db, treeId, replyId)

      await queue(treeId, async () => snapshotReporting(treeId, replyId, row))
      swaps.replyFinished(treeId)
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
