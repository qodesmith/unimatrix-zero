import type {Desktop} from '#modules/tree-files/main'
import type {CleanupDeps} from './cleanup'
import type {FiguresDeps} from './figures'
import type {StorageTarget} from '@uz/contract/storage'

import {sessionReferences} from '#modules/sessions/main'
import {
  fileManagerOf,
  treeFoldersOf,
  treesFolderOf,
} from '#modules/tree-files/main'
import fs from 'node:fs'

import {attachmentIdsOf, draftAttachmentIdsOf} from './census'
import {createCleanup} from './cleanup'
import {createFigures, totalOf} from './figures'

/** Leaves the first seconds after launch to the window and the hosts. */
const LAUNCH_SWEEP_DELAY_MS = 10_000

export interface StorageDeps extends CleanupDeps {
  userData: string
  treeFiles: CleanupDeps['treeFiles'] & FiguresDeps['treeFiles']
  attachments: CleanupDeps['attachments'] & FiguresDeps['attachments']
  desktop: Pick<Desktop, 'reveal' | 'platform'>
  afterLaunch?: (run: () => void) => void
}

export type Storage = ReturnType<typeof createStorage>

/** The cleanup runs in the background and never blocks or throws to the caller. */
export function createStorage({
  afterLaunch = run => setTimeout(run, LAUNCH_SWEEP_DELAY_MS),
  ...deps
}: StorageDeps) {
  const {db, userData, desktop} = deps
  const launchedAt = new Date()
  const figures = createFigures(deps)
  const cleanup = createCleanup(deps)

  function cleanAfter<T>(
    treeIds: string[],
    drafted: ReadonlySet<string>,
    removing: boolean,
    change: () => T
  ): T {
    const attachments = {
      ids: attachmentIdsOf(db, treeIds).filter(id => !drafted.has(id)),
    }

    const sessions = sessionReferences(db)
      .filter(({treeId}) => treeIds.includes(treeId))
      .map(({provider, sessionId}) => ({provider, sessionId}))

    const changed = change()

    cleanup.clean(
      removing
        ? {removedTrees: treeIds, changedTrees: [], attachments, sessions}
        : {removedTrees: [], changedTrees: treeIds, attachments, sessions}
    )

    return changed
  }

  return {
    ...figures,

    async overview() {
      await cleanup.settled()

      return {
        ...(await figures.overview()),
        fileManager: fileManagerOf(desktop.platform),
      }
    },

    async figure(target: StorageTarget): Promise<number | null> {
      const measured = await figures.breakdown(target)

      return measured && totalOf(measured)
    },

    reveal(treeId: string) {
      const {first, store} = treeFoldersOf(userData, treeId)

      desktop.reveal(
        [first, store].find(folder => fs.existsSync(folder)) ??
          treesFolderOf(userData)
      )
    },

    /**
     * The attachments and sessions are read before `remove`, as their links go
     * with the rows. A failed Prompt's attachments stay for its draft, or until
     * the next launch.
     */
    deleting<T>(target: StorageTarget, remove: () => T): T {
      const treeIds =
        target.kind === 'trees' ? [...new Set(target.treeIds)] : [target.treeId]

      const drafted = new Set(
        target.kind === 'prompt'
          ? draftAttachmentIdsOf(db, target.promptId)
          : []
      )

      return cleanAfter(treeIds, drafted, target.kind === 'trees', remove)
    },

    /** Leaves the Trees' folders to what replaces them. */
    replacing<T>(treeIds: string[], replace: () => T): T {
      return cleanAfter([...new Set(treeIds)], new Set(), false, replace)
    },

    /** No Input holds a draft from before launch. */
    sweepAfterLaunch() {
      afterLaunch(() => cleanup.sweep(launchedAt))
    },

    settled: async () => cleanup.settled(),
  }
}
