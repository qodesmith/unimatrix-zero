import type {Answers} from '#modules/test-main/main'
import type {StorageBreakdown} from '@uz/contract/storage'
import type {Tree} from '@uz/contract/trees'

import {MIB} from '@uz/contract/sizes'

export interface FakeStorage {
  free?: number
  trees?: Record<string, Partial<StorageBreakdown>>
}

const GONE = {ok: false, error: {code: 'not-found', message: 'Gone'}} as const

const SOME: StorageBreakdown = {
  turns: 64 * 1024,
  providerSessions: 2 * MIB,
  attachments: 0,
  extractions: 0,
  fileHistory: 512 * 1024,
  largeFiles: 0,
  workingCopies: 0,
}

const NONE: StorageBreakdown = {
  turns: 0,
  providerSessions: 0,
  attachments: 0,
  extractions: 0,
  fileHistory: 0,
  largeFiles: 0,
  workingCopies: 0,
}

const APP_ITSELF = MIB

export function fakeStorage(
  trees: readonly Tree[],
  saved: FakeStorage = {}
): Answers {
  function breakdownOf(treeId: string): StorageBreakdown {
    const set = saved.trees?.[treeId]

    return set ? {...NONE, ...set} : SOME
  }

  function bytesOf(treeId: string) {
    return Object.values(breakdownOf(treeId)).reduce((sum, n) => sum + n, 0)
  }

  function overview() {
    const sized = trees
      .map(tree => ({
        treeId: tree.id,
        title: tree.title,
        bytes: bytesOf(tree.id),
        breakdown: breakdownOf(tree.id),
      }))
      .toSorted((a, b) => b.bytes - a.bytes)

    return {
      total: APP_ITSELF + sized.reduce((sum, tree) => sum + tree.bytes, 0),
      free: saved.free ?? 120 * 1024 * MIB,
      trees: sized,
      fileManager: 'finder' as const,
    }
  }

  return {
    'storage.overview': () => ({ok: true, value: overview()}),
    'storage.reveal': ({treeId}) =>
      trees.some(tree => tree.id === treeId) ? {ok: true, value: {}} : GONE,
    'storage.figure': ({target}) => {
      if (target.kind === 'prompt') {
        const bytes = Math.round(bytesOf(target.treeId) / 3)

        return {ok: true, value: {bytes}}
      }

      const bytes = target.treeIds.reduce((sum, id) => sum + bytesOf(id), 0)

      return {ok: true, value: {bytes}}
    },
  }
}
