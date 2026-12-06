import {useLinkedFolder, useWorkInFolder} from '#modules/tree-files/main'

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
