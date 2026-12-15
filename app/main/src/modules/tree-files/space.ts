import type {Database} from '#modules/database/main'
import type {Git} from './git'
import type {PlannedClaim} from './working-copies'

import {fitsOnDisk} from '@uz/contract/sizes'

import {errorOf} from './failures'
import {storeOfTree} from './folder'
import {entriesOf} from './large-files'
import {snapshotToCheckOut} from './working-copies'

export async function snapshotSize(
  git: Git,
  store: string,
  commit: string | null
) {
  const entries = await entriesOf(git, store, commit)

  return [...entries.values()].reduce((sum, {size}) => sum + size, 0)
}

interface WorkingCopySpaceDeps {
  db: Database
  userData: string
  git: Git
  freeSpace: (folder: string) => Promise<number>
  report: (error: Error) => void
}

export function createWorkingCopySpace({
  db,
  userData,
  git,
  freeSpace,
  report,
}: WorkingCopySpaceDeps) {
  /** A Snapshot it can't size counts as empty: the fill reports why. */
  async function sizeOf(treeId: string, commit: string | null) {
    try {
      return await snapshotSize(git, storeOfTree(userData, treeId), commit)
    } catch (error) {
      report(errorOf(error))

      return 0
    }
  }

  /**
   * What a claim's new Working copy needs free and what is, when it doesn't
   * fit; null when it fits or the claim fills no folder.
   */
  async function lackingSpaceFor(claim: PlannedClaim) {
    const commit = snapshotToCheckOut(db, claim)

    if (commit === undefined) return null

    const needed = await sizeOf(claim.treeId, commit)
    const free = await freeSpace(userData)

    return fitsOnDisk(needed, free) ? null : {needed, free}
  }

  return {lackingSpaceFor}
}
