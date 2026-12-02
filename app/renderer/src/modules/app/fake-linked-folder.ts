import type {Command, CommandOutcome, CommandType} from '@uz/contract/commands'
import type {Tree} from '@uz/contract/trees'

export type LinkedFolderCommand = Extract<
  Command,
  {
    type:
      | 'tree.work-in-folder'
      | 'tree.move-files-to-folder'
      | 'tree.put-thread-in-folder'
      | 'tree.set-folder-sync'
      | 'tree.stop-working-in-folder'
  }
>

export function isLinkedFolderCommand(
  command: Command
): command is LinkedFolderCommand {
  return [
    'tree.work-in-folder',
    'tree.move-files-to-folder',
    'tree.put-thread-in-folder',
    'tree.set-folder-sync',
    'tree.stop-working-in-folder',
  ].includes(command.type)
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
      linkedFolder: {path: folder, replyId: command.replyId, sync: false},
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
        }))
      case 'tree.put-thread-in-folder': {
        const put = editFolder(command.treeId, folder => ({
          ...folder,
          replyId: command.replyId,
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
