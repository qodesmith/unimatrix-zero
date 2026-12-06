import type {Database} from '#modules/database/main'
import type {Desktop} from './desktop'
import type {Git} from './git'
import type {VersionedFolder} from './store'
import type {Claim, WorkingCopyRow} from './working-copies'

import {randomUUID} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import {errorOf, fillFailure} from './failures'
import {folderOf, indexIn, storeOfTree} from './folder'
import {bringLeftOut, leftOutOf} from './ignored'
import {notesOf} from './notes'
import {runSetup} from './setup'
import {snapshotToStart} from './snapshot-rows'
import {checkOut, storeExists} from './store'
import {
  linkedFolderOf,
  replyRunningIn,
  saveFilled,
  setupCommandOf,
  sourceOf,
} from './working-copies'

interface FillingDeps {
  db: Database
  userData: string
  desktop: Pick<Desktop, 'platform'>
  git: Git
  queue: <T>(treeId: string, work: () => Promise<T>) => Promise<T>
  report: (error: Error) => void
  versioned: (row: WorkingCopyRow) => VersionedFolder
}

/**
 * A new Working copy gets the parent Reply's Snapshot and left-out files,
 * then runs the Tree's setup command.
 */
export function createFilling({
  db,
  userData,
  desktop,
  git,
  queue,
  report,
  versioned,
}: FillingDeps) {
  function storeOf(treeId: string) {
    return storeOfTree(userData, treeId)
  }

  function indexOf(treeId: string, id: string) {
    return indexIn(storeOf(treeId), id)
  }

  /** The left-out files that didn't come, or null when they can't be named. */
  async function leftOutBrought(
    row: WorkingCopyRow,
    parentReplyId: string | null
  ): Promise<string[] | null> {
    if (parentReplyId === null) return []

    const source = sourceOf(db, parentReplyId)
    const store = storeOf(row.treeId)

    if (!source) return null

    if (source.id === row.id || !storeExists(store)) return []

    const from = {
      store,
      index: indexOf(row.treeId, `left-out.${randomUUID()}`),
      folder: folderOf(userData, source),
      excludesFrom: linkedFolderOf(db, row.treeId),
    }

    try {
      // Its files may be half written.
      if (replyRunningIn(db, source.id)) return await leftOutOf(git, from)

      return await bringLeftOut(git, from, {
        to: folderOf(userData, row),
        platform: desktop.platform,
      })
    } catch (error) {
      report(errorOf(error))

      return null
    }
  }

  async function fill(
    row: WorkingCopyRow,
    claim: Pick<Claim, 'replyId' | 'parentReplyId'>
  ) {
    const olderSnapshot = await queue(row.treeId, async () => {
      const {commit, older} =
        row.handEdits === null
          ? snapshotToStart(db, row.treeId, claim)
          : {commit: row.handEdits, older: false}

      if (commit) await checkOut(git, versioned(row), commit)

      return older
    })

    const leftBehind = await leftOutBrought(row, claim.parentReplyId)
    const command = setupCommandOf(db, row.treeId)
    const folder = folderOf(userData, row)

    const setupFailure =
      command === null
        ? null
        : await runSetup(desktop.platform, command, folder)

    // After the Tree stopped working in its folder, `row.missingFiles` names
    // the ignored files that folder had.
    const missingFiles = [
      ...new Set([...row.missingFiles, ...(leftBehind ?? [])]),
    ].filter(entry => !fs.existsSync(path.join(folder, ...entry.split('/'))))

    const notes = {
      missingFiles,
      missingUnknown: leftBehind === null || row.missingUnknown,
      olderSnapshot,
      setupFailure,
    }

    saveFilled(db, row.id, notes)

    return notesOf(db, userData, {...row, ...notes})
  }

  async function fillReporting(
    row: WorkingCopyRow,
    claim: Pick<Claim, 'replyId' | 'parentReplyId'>
  ) {
    try {
      return await fill(row, claim)
    } catch (caught) {
      const error = errorOf(caught)

      report(error)

      throw fillFailure(error)
    }
  }

  return {fillReporting}
}
