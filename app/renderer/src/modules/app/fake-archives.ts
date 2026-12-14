import type {RestorePreview} from '@uz/contract/archives'
import type {Command, CommandOutcome, CommandType} from '@uz/contract/commands'
import type {Tree} from '@uz/contract/trees'

import {ARCHIVE_EXTENSION} from '@uz/contract/archives'
import {GIB, MIB} from '@uz/contract/sizes'
import {treeName} from '@uz/contract/trees'

export type ArchiveCommand = Extract<Command, {type: `archive.${string}`}>

const PER_TREE = {
  turns: 96 * 1024,
  attachments: 3 * MIB,
  treeFiles: 18 * MIB,
  providerSessions: 2 * MIB,
}

const APP_DATA = 40 * 1024

const FREE = 120 * GIB

type ContentsCommand = Extract<ArchiveCommand, {target: unknown}>

export const PICKED_ARCHIVE = '00000000-0000-4000-8000-0000000000f2'

export interface FakeRestore {
  /** What opening an Archive shows; picking without one is canceled. */
  preview?: RestorePreview
  openError?: string
  restoreError?: string
}

const NOT_AN_ARCHIVE =
  'This file isn’t an Archive Unimatrix Zero can restore. It may be damaged, or it may not be an Archive. Pick a .uzarchive file the app saved.'

function refused(message: string): CommandOutcome<CommandType> {
  return {ok: false, error: {code: 'handler-failed', message}}
}

function answerRestore(
  command: Exclude<ArchiveCommand, ContentsCommand>,
  {preview, openError, restoreError}: FakeRestore
): CommandOutcome<CommandType> {
  if (command.type === 'archive.pick') {
    return {ok: true, value: {fileId: preview ? PICKED_ARCHIVE : null}}
  }

  if (command.type === 'archive.open') {
    if (openError !== undefined) return refused(openError)

    return preview ? {ok: true, value: preview} : refused(NOT_AN_ARCHIVE)
  }

  if (restoreError !== undefined) return refused(restoreError)

  const added = preview?.added.length ?? 0

  return {
    ok: true,
    value: {restored: added + command.useArchived.length},
  }
}

export function isArchiveCommand(command: Command): command is ArchiveCommand {
  return command.type.startsWith('archive.')
}

export function fakeArchives(
  trees: readonly Tree[],
  restore: FakeRestore = {}
) {
  function contents(target: ContentsCommand['target']) {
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

  return function answer(command: ArchiveCommand): CommandOutcome<CommandType> {
    if (!('target' in command)) return answerRestore(command, restore)

    const found = contents(command.target)

    if (!found) {
      return {
        ok: false,
        error: {code: 'not-found', message: 'That Tree is gone.'},
      }
    }

    if (command.type === 'archive.save') return {ok: true, value: {saved: true}}

    return {ok: true, value: found}
  }
}
