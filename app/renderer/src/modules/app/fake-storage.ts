import type {Command, CommandOutcome, CommandType} from '@uz/contract/commands'
import type {StorageBreakdown} from '@uz/contract/storage'
import type {Tree} from '@uz/contract/trees'

import {MIB} from '@uz/contract/sizes'

export type StorageCommand = Extract<Command, {type: `storage.${string}`}>

export interface FakeStorage {
  free?: number
  /** By Tree id; a Tree left out holds a little of each. */
  trees?: Record<string, Partial<StorageBreakdown>>
}

const GONE = {ok: false, error: {code: 'not-found', message: 'Gone'}} as const

const SOME: StorageBreakdown = {
  messages: 64 * 1024,
  providerSessions: 2 * MIB,
  attachments: 0,
  extractions: 0,
  fileHistory: 512 * 1024,
  largeFiles: 0,
  workingCopies: 0,
}

const NONE: StorageBreakdown = {
  messages: 0,
  providerSessions: 0,
  attachments: 0,
  extractions: 0,
  fileHistory: 0,
  largeFiles: 0,
  workingCopies: 0,
}

/** The app's own files beside its Trees, such as its database. */
const APP_ITSELF = MIB

export function isStorageCommand(command: Command): command is StorageCommand {
  return command.type.startsWith('storage.')
}

export function fakeStorage(trees: readonly Tree[], saved: FakeStorage = {}) {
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

  return function answer(command: StorageCommand): CommandOutcome<CommandType> {
    if (command.type === 'storage.overview') {
      return {ok: true, value: overview()}
    }

    if (command.type === 'storage.reveal') {
      return trees.some(tree => tree.id === command.treeId)
        ? {ok: true, value: {}}
        : GONE
    }

    const {target} = command

    if (target.kind === 'branch') {
      return {ok: true, value: {bytes: Math.round(bytesOf(target.treeId) / 3)}}
    }

    const bytes = target.treeIds.reduce((sum, id) => sum + bytesOf(id), 0)

    return {ok: true, value: {bytes}}
  }
}
