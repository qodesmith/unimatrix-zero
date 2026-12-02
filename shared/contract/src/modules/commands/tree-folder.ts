import {z} from 'zod'

/**
 * `folder` null asks the user to pick one. The Thread ending at `replyId`
 * goes into it; null takes the Thread of the Tree's newest Reply.
 */
export const TreeWorkInFolderCommand = z.strictObject({
  type: z.literal('tree.work-in-folder'),
  treeId: z.uuid(),
  replyId: z.uuid().nullable(),
  folder: z.string().min(1).nullable(),
})

/**
 * "Move the Tree's files to a folder…": "Work in a folder…" taking only a new
 * or empty folder, whatever the Tree holds.
 */
export const TreeMoveFilesToFolderCommand = z.strictObject({
  type: z.literal('tree.move-files-to-folder'),
  treeId: z.uuid(),
  replyId: z.uuid().nullable(),
  folder: z.string().min(1).nullable(),
})

/** `not-empty`: only an empty folder can take the Tree's files. */
export const TreeWorkInFolderResult = z.strictObject({
  outcome: z.enum(['linked', 'canceled', 'not-empty']),
})

/** The Thread ending at `replyId` takes the Linked folder from the one in it. */
export const TreePutThreadInFolderCommand = z.strictObject({
  type: z.literal('tree.put-thread-in-folder'),
  treeId: z.uuid(),
  replyId: z.uuid(),
})

/** "Keep the folder in sync with the selected Thread". */
export const TreeSetFolderSyncCommand = z.strictObject({
  type: z.literal('tree.set-folder-sync'),
  treeId: z.uuid(),
  sync: z.boolean(),
})

export const TreeStopWorkingInFolderCommand = z.strictObject({
  type: z.literal('tree.stop-working-in-folder'),
  treeId: z.uuid(),
})

/** Where a Tree works: its Linked folder, and the Thread in it. */
export const TREE_FOLDER_COMMANDS = [
  TreeWorkInFolderCommand,
  TreeMoveFilesToFolderCommand,
  TreePutThreadInFolderCommand,
  TreeSetFolderSyncCommand,
  TreeStopWorkingInFolderCommand,
] as const
