import {
  TreeFileDetailsSchema,
  TreeFileIdSchema,
  TreeFileSchema,
} from '#modules/tree-files/main'
import {z} from 'zod'

const TreeFilesListCommand = z.strictObject({
  type: z.literal('tree-files.list'),
  treeId: z.uuid(),
  replyId: z.uuid(),
})

const TreeFilesListResult = z.strictObject({
  files: z.array(TreeFileSchema),
  onDisk: z.boolean(),
  endsThread: z.boolean(),
})

/** Main watches the shown Reply's folder while it is a leaf on disk. */
const TreeFilesShowCommand = z.strictObject({
  type: z.literal('tree-files.show'),
  shown: z.strictObject({treeId: z.uuid(), replyId: z.uuid()}).nullable(),
})

const TreeFilesSaveCopyCommand = z.strictObject({
  type: z.literal('tree-files.save-copy'),
  treeId: z.uuid(),
  replyId: z.uuid(),
})

const SavedResult = z.strictObject({
  saved: z.boolean(),
})

const TreeFileDescribeCommand = z.strictObject({
  type: z.literal('tree-file.describe'),
  fileId: TreeFileIdSchema,
})

const TreeFileOpenWithSchema = z.enum([
  'default-app',
  'browser',
  'editor',
  'quick-look',
])

export type TreeFileOpenWith = z.infer<typeof TreeFileOpenWithSchema>

/**
 * `default-app` is refused for a file `notOpened`, and `browser` for a program
 * or a file that isn't HTML.
 */
const TreeFileOpenCommand = z.strictObject({
  type: z.literal('tree-file.open'),
  fileId: TreeFileIdSchema,
  with: TreeFileOpenWithSchema,
})

const TreeFileRevealCommand = z.strictObject({
  type: z.literal('tree-file.reveal'),
  fileId: TreeFileIdSchema,
})

const TreeFileSaveCopyCommand = z.strictObject({
  type: z.literal('tree-file.save-copy'),
  fileId: TreeFileIdSchema,
})

const TreeFileThumbnailCommand = z.strictObject({
  type: z.literal('tree-file.thumbnail'),
  fileId: TreeFileIdSchema,
})

const TreeFileThumbnailResult = z.strictObject({
  dataUrl: z.string().startsWith('data:image/').nullable(),
})

export const TREE_FILE_COMMANDS = [
  TreeFilesListCommand,
  TreeFilesSaveCopyCommand,
  TreeFilesShowCommand,
  TreeFileDescribeCommand,
  TreeFileOpenCommand,
  TreeFileRevealCommand,
  TreeFileSaveCopyCommand,
  TreeFileThumbnailCommand,
] as const

const Done = z.strictObject({})

export const TREE_FILE_RESULTS = {
  'tree-files.list': TreeFilesListResult,
  'tree-files.save-copy': SavedResult,
  'tree-files.show': Done,
  'tree-file.describe': TreeFileDetailsSchema,
  'tree-file.open': Done,
  'tree-file.reveal': Done,
  'tree-file.save-copy': SavedResult,
  'tree-file.thumbnail': TreeFileThumbnailResult,
} as const
