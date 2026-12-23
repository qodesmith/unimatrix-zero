import {z} from 'zod'

const TreeWorkInFolderCommand = z.strictObject({
  type: z.literal('tree.work-in-folder'),
  treeId: z.uuid(),
  replyId: z.uuid().nullable(),
  folder: z.string().min(1).nullable(),
})

const TreeMoveFilesToFolderCommand = z.strictObject({
  type: z.literal('tree.move-files-to-folder'),
  treeId: z.uuid(),
  replyId: z.uuid().nullable(),
  folder: z.string().min(1).nullable(),
})

export const TreeWorkInFolderResult = z.strictObject({
  outcome: z.enum(['linked', 'canceled', 'not-empty']),
})

/**
 * `replaceFolderFiles`: the user confirmed replacing the files of a folder no
 * Thread is in, which then aren't kept anywhere.
 */
const TreePutThreadInFolderCommand = z.strictObject({
  type: z.literal('tree.put-thread-in-folder'),
  treeId: z.uuid(),
  replyId: z.uuid(),
  replaceFolderFiles: z.boolean(),
})

const TreeSetFolderSyncCommand = z.strictObject({
  type: z.literal('tree.set-folder-sync'),
  treeId: z.uuid(),
  sync: z.boolean(),
})

const TreeStopWorkingInFolderCommand = z.strictObject({
  type: z.literal('tree.stop-working-in-folder'),
  treeId: z.uuid(),
})

export const TREE_FOLDER_COMMANDS = [
  TreeWorkInFolderCommand,
  TreeMoveFilesToFolderCommand,
  TreePutThreadInFolderCommand,
  TreeSetFolderSyncCommand,
  TreeStopWorkingInFolderCommand,
] as const
