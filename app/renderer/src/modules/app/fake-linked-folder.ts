import type {Answers} from '#modules/test-main/main'
import type {Command, CommandOutcome} from '@uz/contract/commands'
import type {Tree} from '@uz/contract/trees'

type LinkCommand = Extract<
  Command,
  {type: 'tree.work-in-folder' | 'tree.move-files-to-folder'}
>

interface FakeLinkedFolderInput {
  pickedFolders: string[]
  notEmptyFolders: string[]
  changeTree: (
    treeId: string,
    edit: (tree: Tree) => Tree
  ) => CommandOutcome<'tree.open'>
}

export function fakeLinkedFolder({
  pickedFolders,
  notEmptyFolders,
  changeTree,
}: FakeLinkedFolderInput): Answers {
  function link(command: LinkCommand): CommandOutcome<LinkCommand['type']> {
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

  return {
    'tree.work-in-folder': link,
    'tree.move-files-to-folder': link,
    'tree.set-folder-sync': ({treeId, sync}) =>
      editFolder(treeId, folder => ({
        ...folder,
        sync,
        syncFailure: sync ? folder.syncFailure : null,
      })),
    'tree.put-thread-in-folder': ({treeId, replyId}) => {
      const put = editFolder(treeId, folder => ({
        ...folder,
        replyId,
        syncFailure: null,
      }))

      return put.ok ? {ok: true, value: {}} : put
    },
    'tree.stop-working-in-folder': ({treeId}) => {
      const stopped = editFolder(treeId, () => null)

      return stopped.ok ? {ok: true, value: {}} : stopped
    },
  }
}
