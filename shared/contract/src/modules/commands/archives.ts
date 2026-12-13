import {
  ArchiveContentsSchema,
  ArchiveTargetSchema,
} from '#modules/archives/main'
import {z} from 'zod'

/** What the Archive would hold, with sizes, and the free space to check. */
const ArchiveContentsCommand = z.strictObject({
  type: z.literal('archive.contents'),
  target: ArchiveTargetSchema,
})

/** Main asks where to save it, then checks that disk before writing. */
const ArchiveSaveCommand = z.strictObject({
  type: z.literal('archive.save'),
  target: ArchiveTargetSchema,
})

export const ARCHIVE_COMMANDS = [
  ArchiveContentsCommand,
  ArchiveSaveCommand,
] as const

export const ARCHIVE_RESULTS = {
  'archive.contents': ArchiveContentsSchema,
  'archive.save': z.strictObject({saved: z.boolean()}),
} as const
