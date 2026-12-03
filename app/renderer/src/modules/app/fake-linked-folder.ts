import type {Command, CommandOutcome, CommandType} from '@uz/contract/commands'
import type {Tree} from '@uz/contract/trees'

import {TREE_FOLDER_COMMANDS} from '@uz/contract/commands'

type LinkedFolderType =
  (typeof TREE_FOLDER_COMMANDS)[number]['shape']['type']['value']

export type LinkedFolderCommand = Extract<Command, {type: LinkedFolderType}>

const LINKED_FOLDER_TYPES = new Set<CommandType>(
  TREE_FOLDER_COMMANDS.map(schema => schema.shape.type.value)
)

export function isLinkedFolderCommand(
  command: Command
): command is LinkedFolderCommand {
  return LINKED_FOLDER_TYPES.has(command.type)
}

interface FakeLinkedFolderInput {
  /** What the folder picker gives, one pick each. */
  pickedFolders: string[]
  /** Folders that aren't empty, which neither command takes in this fake. */
  notEmptyFolders: string[]
  changeTree: (
    treeId: string,
    edit: (tree: Tree) => Tree
  ) => CommandOutcome<CommandType>
}

/** Answers the Linked folder's commands, each publishing the changed Tree. */
export function fakeLinkedFolder({
  pickedFolders,
  notEmptyFolders,
  changeTree,
}: FakeLinkedFolderInput) {
  function link(
    command: Extract<
      LinkedFolderCommand,
      {type: 'tree.work-in-folder' | 'tree.move-files-to-folder'}
    >
  ): CommandOutcome<CommandType> {
    const folder = command.folder ?? pickedFolders.shift() ?? null

    if (folder === null) return {ok: true, value: {outcome: 'canceled'}}

    if (notEmptyFolders.includes(folder)) {
      return {ok: true, value: {outcome: 'not-empty'}}
    }

    const linked = changeTree(command.treeId, tree => ({
      ...tree,
      linkedFolder: {
        path: folder,
        replyId: command.replyId,
        sync: false,
        syncFailure: null,
      },
    }))

    return linked.ok ? {ok: true, value: {outcome: 'linked'}} : linked
  }

  function editFolder(
    treeId: string,
    edit: (folder: NonNullable<Tree['linkedFolder']>) => Tree['linkedFolder']
  ) {
    return changeTree(treeId, tree =>
      tree.linkedFolder
        ? {...tree, linkedFolder: edit(tree.linkedFolder)}
        : tree
    )
  }

  return function answerLinkedFolder(
    command: LinkedFolderCommand
  ): CommandOutcome<CommandType> {
    switch (command.type) {
      case 'tree.work-in-folder':
      case 'tree.move-files-to-folder':
        return link(command)
      case 'tree.set-folder-sync':
        return editFolder(command.treeId, folder => ({
          ...folder,
          sync: command.sync,
          syncFailure: command.sync ? folder.syncFailure : null,
        }))
      case 'tree.put-thread-in-folder': {
        const put = editFolder(command.treeId, folder => ({
          ...folder,
          replyId: command.replyId,
          syncFailure: null,
        }))

        return put.ok ? {ok: true, value: {}} : put
      }

      case 'tree.stop-working-in-folder': {
        const stopped = editFolder(command.treeId, () => null)

        return stopped.ok ? {ok: true, value: {}} : stopped
      }

      default:
        throw new Error('Unknown Linked folder command.')
    }
  }
}
