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

import {attachmentIdsOf} from './census'
import {createCleanup} from './cleanup'
import {createFigures, totalOf} from './figures'

/** Leaves the first seconds after launch to the window and the hosts. */
const LAUNCH_SWEEP_DELAY_MS = 10_000

export interface StorageDeps extends CleanupDeps {
  userData: string
  treeFiles: CleanupDeps['treeFiles'] & FiguresDeps['treeFiles']
  attachments: CleanupDeps['attachments'] & FiguresDeps['attachments']
  desktop: Pick<Desktop, 'reveal' | 'platform'>
}

export type Storage = ReturnType<typeof createStorage>

/**
 * Figures of what a deletion frees, and the cleanup after one, which runs in
 * the background and never blocks or throws to the caller.
 */
export function createStorage(deps: StorageDeps) {
  const {db, userData, desktop} = deps
  const launchedAt = new Date()
  const figures = createFigures(deps)
  const cleanup = createCleanup(deps)

  return {
    ...figures,

    async overview() {
      return {
        ...(await figures.overview()),
        fileManager: fileManagerOf(desktop.platform),
      }
    },

    /** Null when the target is gone. */
    async figure(target: StorageTarget): Promise<number | null> {
      const measured = await figures.breakdown(target)

      return measured && totalOf(measured)
    },

    /** The Tree's first Working copy, else its store, else every Tree's folder. */
    reveal(treeId: string) {
      const {first, store} = treeFoldersOf(userData, treeId)

      desktop.reveal(
        [first, store].find(folder => fs.existsSync(folder)) ??
          treesFolderOf(userData)
      )
    },

    /**
     * Runs `remove`, then cleans up after it. The attachments the Prompts
     * carried and the sessions the Replies referenced are read first: their
     * links go with them, and a Subagent's copy with its Reply.
     */
    deleting<T>(target: StorageTarget, remove: () => T): T {
      const treeIds =
        target.kind === 'trees' ? [...new Set(target.treeIds)] : [target.treeId]

      const attachments = {ids: attachmentIdsOf(db, treeIds)}

      const sessions = sessionReferences(db)
        .filter(({treeId}) => treeIds.includes(treeId))
        .map(({provider, sessionId}) => ({provider, sessionId}))

      const removed = remove()

      cleanup.clean(
        target.kind === 'trees'
          ? {removedTrees: treeIds, changedTrees: [], attachments, sessions}
          : {removedTrees: [], changedTrees: treeIds, attachments, sessions}
      )

      return removed
    },

    /** No Input holds a draft from before launch. */
    sweepAfterLaunch() {
      setTimeout(() => cleanup.sweep(launchedAt), LAUNCH_SWEEP_DELAY_MS)
    },

    sweep: (since: Date) => cleanup.sweep(since),
    settled: async () => cleanup.settled(),
  }
}
