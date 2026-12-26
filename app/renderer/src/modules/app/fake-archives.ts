import type {Answers} from '#modules/test-main/main'
import type {RestorePreview} from '@uz/contract/archives'
import type {Command} from '@uz/contract/commands'
import type {Tree} from '@uz/contract/trees'

import {refusedWith} from '#modules/test-main/main'
import {ARCHIVE_EXTENSION} from '@uz/contract/archives'
import {GIB, MIB} from '@uz/contract/sizes'
import {treeName} from '@uz/contract/trees'

const PER_TREE = {
  turns: 96 * 1024,
  attachments: 3 * MIB,
  treeFiles: 18 * MIB,
  providerSessions: 2 * MIB,
}

const APP_DATA = 40 * 1024

const FREE = 120 * GIB

type Target = Extract<Command, {type: 'archive.contents'}>['target']

export const PICKED_ARCHIVE = '00000000-0000-4000-8000-0000000000f2'

export interface FakeRestore {
  preview?: RestorePreview
  openError?: string
  restoreError?: string
}

const NOT_AN_ARCHIVE =
  'This file isn’t an Archive Unimatrix Zero can restore. It may be damaged, or it may not be an Archive. Pick a .uzarchive file the app saved.'

const TREE_GONE = {
  ok: false,
  error: {code: 'not-found', message: 'That Tree is gone.'},
} as const

export function fakeArchives(
  trees: readonly Tree[],
  {preview, openError, restoreError}: FakeRestore = {}
): Answers {
  function contents(target: Target) {
    if (target.kind === 'everything') {
      const n = trees.length

      const parts = {
        turns: n * PER_TREE.turns,
        attachments: n * PER_TREE.attachments,
        treeFiles: n * PER_TREE.treeFiles,
        providerSessions: n * PER_TREE.providerSessions,
        appData: APP_DATA,
      }

      const total = Object.values(parts).reduce((sum, bytes) => sum + bytes, 0)

      return {
        name: `Unimatrix Zero 2026-12-13${ARCHIVE_EXTENSION}`,
        trees: n,
        parts,
        total,
        needed: total,
        free: FREE,
        missingAttachments: 0,
      }
    }

    const tree = trees.find(({id}) => id === target.treeId)

    if (!tree) return null

    const total = Object.values(PER_TREE).reduce((sum, bytes) => sum + bytes, 0)

    return {
      name: `${treeName(tree)}${ARCHIVE_EXTENSION}`,
      trees: 1,
      parts: {...PER_TREE, appData: null},
      total,
      needed: total,
      free: FREE,
      missingAttachments: 0,
    }
  }

  return {
    'archive.contents': ({target}) => {
      const value = contents(target)

      return value ? {ok: true, value} : TREE_GONE
    },
    'archive.save': ({target}) =>
      contents(target) ? {ok: true, value: {saved: true}} : TREE_GONE,
    'archive.pick': () => ({
      ok: true,
      value: {fileId: preview ? PICKED_ARCHIVE : null},
    }),
    'archive.open': () => {
      if (openError !== undefined) return refusedWith(openError)

      return preview ? {ok: true, value: preview} : refusedWith(NOT_AN_ARCHIVE)
    },
    'archive.restore': ({useArchived}) => {
      if (restoreError !== undefined) return refusedWith(restoreError)

      const added = preview?.added.length ?? 0

      return {ok: true, value: {restored: added + useArchived.length}}
    },
  }
}
