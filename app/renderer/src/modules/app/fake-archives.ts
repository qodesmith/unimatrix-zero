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

export function isArchiveCommand(command: Command): command is ArchiveCommand {
  return command.type.startsWith('archive.')
}

export function fakeArchives(trees: readonly Tree[]) {
  function contents(target: ArchiveCommand['target']) {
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
