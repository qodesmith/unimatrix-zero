import {
  ArchiveContentsSchema,
  ArchiveTargetSchema,
  RestorePreviewSchema,
  RestoreRequestSchema,
} from '#modules/archives/main'
import {z} from 'zod'

const ArchiveContentsCommand = z.strictObject({
  type: z.literal('archive.contents'),
  target: ArchiveTargetSchema,
})

/** Main asks where to save it, then checks that disk before writing. */
const ArchiveSaveCommand = z.strictObject({
  type: z.literal('archive.save'),
  target: ArchiveTargetSchema,
})

const ArchivePickCommand = z.strictObject({type: z.literal('archive.pick')})

const ArchiveOpenCommand = z.strictObject({
  type: z.literal('archive.open'),
  fileId: z.uuid(),
})

const ArchiveRestoreCommand = RestoreRequestSchema.extend({
  type: z.literal('archive.restore'),
})

export const ARCHIVE_COMMANDS = [
  ArchiveContentsCommand,
  ArchiveSaveCommand,
  ArchivePickCommand,
  ArchiveOpenCommand,
  ArchiveRestoreCommand,
] as const

export const ARCHIVE_RESULTS = {
  'archive.contents': ArchiveContentsSchema,
  'archive.save': z.strictObject({saved: z.boolean()}),
  /** Null when the user cancels. */
  'archive.pick': z.strictObject({fileId: z.uuid().nullable()}),
  'archive.open': RestorePreviewSchema,
  'archive.restore': z.strictObject({restored: z.int().nonnegative()}),
} as const
