import {z} from 'zod'

/**
 * `thread`: root to `replyId` in one file. `outline`: the whole Tree in one
 * file. `per-thread`: one file per Thread, in a folder named after the Tree.
 */
const ExportFormatSchema = z.discriminatedUnion('kind', [
  z.strictObject({kind: z.literal('thread'), replyId: z.uuid()}),
  z.strictObject({kind: z.literal('outline')}),
  z.strictObject({kind: z.literal('per-thread')}),
])

export type ExportFormat = z.infer<typeof ExportFormatSchema>

const ExportOptionsSchema = z.strictObject({includeSystemPrompt: z.boolean()})

export type ExportOptions = z.infer<typeof ExportOptionsSchema>

const exportOf = {
  treeId: z.uuid(),
  format: ExportFormatSchema,
  ...ExportOptionsSchema.shape,
}

const ExportPreviewCommand = z.strictObject({
  type: z.literal('export.preview'),
  ...exportOf,
})

/** Main writes the Export it builds itself, never text the window sends. */
const ExportSaveCommand = z.strictObject({
  type: z.literal('export.save'),
  ...exportOf,
})

const ExportFileSchema = z.strictObject({
  name: z.string().min(1),
  markdown: z.string(),
})

export type ExportFile = z.infer<typeof ExportFileSchema>

/** One file, or a folder of them named after the Tree. */
const ExportPreviewResult = z.union([
  z.strictObject({folder: z.null(), files: z.tuple([ExportFileSchema])}),
  z.strictObject({
    folder: z.string().min(1),
    files: z.array(ExportFileSchema).min(1),
  }),
])

export type ExportFiles = z.infer<typeof ExportPreviewResult>

export const EXPORT_COMMANDS = [
  ExportPreviewCommand,
  ExportSaveCommand,
] as const

export const EXPORT_RESULTS = {
  'export.preview': ExportPreviewResult,
  'export.save': z.strictObject({saved: z.boolean()}),
} as const
