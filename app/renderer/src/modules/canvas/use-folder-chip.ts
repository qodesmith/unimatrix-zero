import {useLinkedFolder, useWorkInFolder} from '#modules/tree-files/main'

/**
 * "Work in this folder" on a dropped folder's chip puts the Thread this Input
 * answers in it, and is offered only while the Tree works in no folder.
 */
export function useFolderChip(treeId: string, parentReplyId: string | null) {
  const linkedFolder = useLinkedFolder()
  const workInFolder = useWorkInFolder(treeId, parentReplyId)

  return {
    onWorkInFolder:
      linkedFolder === null && !workInFolder.linking
        ? (folder: string) => workInFolder.start(folder)
        : undefined,
    dialog: workInFolder.dialog,
  }
}
