import type {Database} from '#modules/database/main'
import type {Git} from './git'
import type {VersionedFolder} from './store'
import type {Swap} from './swap-rows'
import type {WorkingCopyRow} from './working-copies'

import {schema} from '#modules/database/main'
import {fitsOnDisk, notEnoughSpaceFor} from '@uz/contract/sizes'
import {eq} from 'drizzle-orm'
import {randomUUID, randomUUIDv7} from 'node:crypto'
import fs from 'node:fs'

import {errorOf} from './failures'
import {folderOf, indexIn, removeWorkingCopy, storeOfTree} from './folder'
import {
  endsThread,
  folderHeld,
  folderOrRefuse,
  linkedRow,
  newCopyFolder,
  replyRow,
  runningIn,
} from './folder-rows'
import {createFolderSync} from './folder-sync'
import {leftOutOf} from './ignored'
import {heldAfter, snapshotToFill} from './snapshot-rows'
import {snapshotSize} from './space'
import {WRITING, saveSwap, undoSwap} from './swap-rows'
import {
  dropSwapSnapshot,
  refuseOverwrites,
  switchTo,
  takeSwapSnapshot,
} from './swap-store'
import {holding} from './working-copies'

const {trees, workingCopies} = schema

const NO_REPLY = 'That Reply no longer exists.'

const EARLIER_TURN =
  'That is an earlier Turn of a Thread. Select the last Reply of the Thread you want in the folder.'

const WRITING_IN_FOLDER =
  'The AI is writing a Reply in the folder. Try again once it finishes.'

const NOT_PUT =
  'The Thread couldn’t be put in the folder, so the folder holds the Thread it did. Try again.'

const NO_THREAD =
  'This folder’s files aren’t part of any Thread now, so putting this Thread there would replace them for good. Try again to be asked first.'

const PART_PUT =
  'The Thread is in the folder, but some of its files couldn’t be written there.'

function folderGone(folder: string) {
  return `The folder ${folder} is gone. Put it back, then try again.`
}

function folderLacksSpace(needed: number, free: number) {
  return `${notEnoughSpaceFor('Putting this Thread in the folder', needed, free)} on that disk. Free up space there, then try again.`
}

function appDiskLacksSpace(free: number) {
  return `${notEnoughSpaceFor('Putting this Thread in the folder', 0, free)} on the app’s disk. Free up space there, then try again.`
}

interface FolderSwapsDeps {
  db: Database
  userData: string
  git: Git
  queue: <T>(treeId: string, work: () => Promise<T>) => Promise<T>
  versioned: (row: WorkingCopyRow) => VersionedFolder
  report: (error: Error) => void
  forgetFolder: (folder: string) => void
  onFolderChanged: (treeId: string) => void
  freeSpace: (folder: string) => Promise<number>
}

function refuseUnconfirmed(
  linked: WorkingCopyRow | null,
  {replaceFolderFiles}: PutOptions
) {
  if (!linked?.headReplyId && !replaceFolderFiles) throw new Error(NO_THREAD)
}

export interface PutOptions {
  /** The user confirmed replacing the files of a folder no Thread is in. */
  replaceFolderFiles: boolean
}

/**
 * A swap snapshots the folder first, then replaces the files its Snapshots
 * hold; what they leave out stays.
 */
export function createFolderSwaps({
  db,
  userData,
  git,
  queue,
  versioned,
  report,
  forgetFolder,
  onFolderChanged,
  freeSpace,
}: FolderSwapsDeps) {
  function storeOf(treeId: string) {
    return storeOfTree(userData, treeId)
  }

  function indexOf(treeId: string, id: string) {
    return indexIn(storeOf(treeId), id)
  }

  function inFolder(treeId: string, folder: string, id: string) {
    return {
      store: storeOf(treeId),
      folder,
      index: indexOf(treeId, id),
      excludesFrom: folder,
    }
  }

  function lastSaved(
    treeId: string,
    replyId: string,
    incoming: WorkingCopyRow | null
  ) {
    return (
      incoming?.handEdits ??
      incoming?.linkSnapshot ??
      snapshotToFill(db, treeId, replyId).commit
    )
  }

  async function incomingFiles(
    treeId: string,
    replyId: string,
    incoming: WorkingCopyRow | null
  ) {
    if (incoming?.filled) {
      const reply = replyRow(db, treeId, replyId)

      return {
        commit: await takeSwapSnapshot(git, versioned(incoming), {
          id: randomUUIDv7(),
          parent: (reply && heldAfter(reply)) ?? null,
        }),
        linkSnapshot: null,
      }
    }

    return {
      commit: lastSaved(treeId, replyId, incoming),
      linkSnapshot: incoming?.linkSnapshot ?? null,
    }
  }

  /**
   * The outgoing Thread's row, holding the folder as it left, when its next
   * Reply can't start from its last Snapshot alone.
   */
  function leavingRow(
    linked: WorkingCopyRow | null,
    {
      id,
      left,
      held,
    }: {id: string; left: string; held: string | null | undefined}
  ): typeof workingCopies.$inferInsert | null {
    if (!linked?.headReplyId) return null

    const asLinked = linked.linkSnapshot !== null || held === undefined

    if (!asLinked && left === held) return null

    return {
      id,
      treeId: linked.treeId,
      folder: newCopyFolder(userData, linked.treeId),
      headReplyId: linked.headReplyId,
      filled: false,
      linkSnapshot: asLinked ? left : null,
      handEdits: asLinked ? null : left,
    }
  }

  function removeIncoming(treeId: string, incoming: WorkingCopyRow | null) {
    if (!incoming || incoming.linked) return

    fs.rmSync(indexOf(treeId, incoming.id), {force: true})
    forgetFolder(folderOf(userData, incoming))
    removeWorkingCopy(userData, incoming.folder).catch(caught => {
      report(errorOf(caught))
    })
  }

  async function refuseUnfitFolder(
    treeId: string,
    folder: string,
    entering: string | null
  ) {
    const needed = await snapshotSize(git, storeOf(treeId), entering)
    const free = await freeSpace(folder)

    if (!fitsOnDisk(needed, free))
      throw new Error(folderLacksSpace(needed, free))

    const appFree = await freeSpace(userData)

    if (!fitsOnDisk(0, appFree)) throw new Error(appDiskLacksSpace(appFree))
  }

  async function switchBack(copy: VersionedFolder, left: string) {
    try {
      await switchTo(git, copy, left)
    } catch (error) {
      report(errorOf(error))
    }
  }

  async function switchAgain(copy: VersionedFolder, entering: string | null) {
    try {
      await switchTo(git, copy, entering)
    } catch (error) {
      report(errorOf(error))
      throw new Error(PART_PUT, {cause: error})
    }
  }

  /**
   * `forget`: the swap that held the files of a folder no Thread was in,
   * which the user agreed to lose.
   */
  async function afterPut(treeId: string, forget: string | null) {
    db.update(trees)
      .set({folderSyncFailure: null})
      .where(eq(trees.id, treeId))
      .run()

    if (forget === null) return

    try {
      await dropSwapSnapshot(git, storeOf(treeId), forget)
    } catch (error) {
      report(errorOf(error))
    }
  }

  /**
   * Once the rows say the incoming Thread is in the folder, its files go in.
   * A switch that fails puts the rows and the folder back, unless a Prompt
   * took the rows meanwhile: its Reply then starts in the folder.
   */
  async function switchIn(
    plan: Swap,
    {
      copy,
      left,
      entering,
      forget,
    }: {
      copy: VersionedFolder
      left: string
      entering: string | null
      forget: string | null
    }
  ) {
    try {
      await switchTo(git, copy, entering)
    } catch (error) {
      report(errorOf(error))

      if (undoSwap(db, plan)) {
        await switchBack(copy, left)
        throw new Error(NOT_PUT, {cause: error})
      }

      removeIncoming(plan.treeId, plan.incoming)
      await switchAgain(copy, entering)
      await afterPut(plan.treeId, forget)

      return
    }

    removeIncoming(plan.treeId, plan.incoming)
    await afterPut(plan.treeId, forget)
  }

  async function putIn(treeId: string, replyId: string, options: PutOptions) {
    const folder = folderOrRefuse(db, treeId)

    if (!replyRow(db, treeId, replyId)) throw new Error(NO_REPLY)

    const linked = linkedRow(db, treeId)

    if (linked?.headReplyId === replyId) return false

    if (!endsThread(db, treeId, replyId)) throw new Error(EARLIER_TURN)

    refuseUnconfirmed(linked, options)

    const incoming = holding(db, treeId, replyId)

    if (runningIn(db, linked) || runningIn(db, incoming)) {
      throw new Error(WRITING)
    }

    if (!fs.existsSync(folder)) throw new Error(folderGone(folder))

    await refuseUnfitFolder(
      treeId,
      folder,
      lastSaved(treeId, replyId, incoming)
    )

    const linkedId = linked?.id ?? randomUUIDv7()
    const copy = inFolder(treeId, folder, linkedId)
    const held = linked ? folderHeld(db, linked) : null
    const leavingId = randomUUIDv7()

    const left = await takeSwapSnapshot(git, copy, {
      id: leavingId,
      parent: held ?? null,
    })

    const entering = await incomingFiles(treeId, replyId, incoming)

    await refuseOverwrites(git, copy, {left, entering: entering.commit})

    const plan: Swap = {
      treeId,
      replyId,
      linked,
      linkedId,
      incoming,
      linkSnapshot: entering.linkSnapshot,
      leaving: leavingRow(linked, {id: leavingId, left, held}),
    }

    saveSwap(db, plan, folder)
    await switchIn(plan, {
      copy,
      left,
      entering: entering.commit,
      forget: linked?.headReplyId ? null : leavingId,
    })

    return true
  }

  const sync = createFolderSync({
    db,
    queue,
    report,
    onFolderChanged,
    putIn: async (treeId, replyId) =>
      putIn(treeId, replyId, {replaceFolderFiles: false}),
  })

  /** Ignored files aren't in the store, so a copy rebuilt from it lacks them. */
  async function missingIn(treeId: string, folder: string) {
    try {
      return await leftOutOf(
        git,
        inFolder(treeId, folder, `left-out.${randomUUID()}`)
      )
    } catch (error) {
      report(errorOf(error))

      return null
    }
  }

  async function stop(treeId: string) {
    const folder = folderOrRefuse(db, treeId)
    const linked = linkedRow(db, treeId)

    if (runningIn(db, linked)) throw new Error(WRITING_IN_FOLDER)

    const missing = linked ? await missingIn(treeId, folder) : []

    db.transaction(tx => {
      if (runningIn(tx, linked)) throw new Error(WRITING_IN_FOLDER)

      tx.update(trees)
        .set({linkedFolder: null, syncFolder: false, folderSyncFailure: null})
        .where(eq(trees.id, treeId))
        .run()

      if (!linked) return

      if (linked.headReplyId === null) {
        tx.delete(workingCopies).where(eq(workingCopies.id, linked.id)).run()

        return
      }

      tx.update(workingCopies)
        .set({
          linked: false,
          filled: false,
          folder: newCopyFolder(userData, treeId),
          missingFiles: missing ?? [],
          missingUnknown: missing === null,
        })
        .where(eq(workingCopies.id, linked.id))
        .run()
    })

    if (linked) fs.rmSync(indexOf(treeId, linked.id), {force: true})

    sync.stopped(treeId)
    forgetFolder(folder)
  }

  return {
    putThreadInFolder: async (
      treeId: string,
      replyId: string,
      options: PutOptions = {replaceFolderFiles: false}
    ) => {
      await queue(treeId, async () => putIn(treeId, replyId, options))
    },

    stopWorkingInFolder: async (treeId: string) =>
      queue(treeId, async () => stop(treeId)),

    setFolderSync: sync.setFolderSync,
    shown: sync.shown,
    replyFinished: sync.replyFinished,
  }
}
