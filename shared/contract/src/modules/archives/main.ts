import {BytesSchema, GIB, formatSize} from '#modules/sizes/main'
import {z} from 'zod'

export const ARCHIVE_EXTENSION = '.uzarchive'

export const ArchiveTargetSchema = z.discriminatedUnion('kind', [
  z.strictObject({kind: z.literal('tree'), treeId: z.uuid()}),
  z.strictObject({kind: z.literal('everything')}),
])

export type ArchiveTarget = z.infer<typeof ArchiveTargetSchema>

/** The order the Archive dialog lists them in. */
const ArchivePartsSchema = z.strictObject({
  turns: BytesSchema,
  attachments: BytesSchema,
  treeFiles: BytesSchema,
  providerSessions: BytesSchema,
  /** Settings, the library and Themes; null for one Tree. */
  appData: BytesSchema.nullable(),
})

export const ARCHIVE_PARTS = ArchivePartsSchema.keyof().options

export type ArchivePart = keyof z.infer<typeof ArchivePartsSchema>

export const ArchiveContentsSchema = z.strictObject({
  name: z.string().min(1),
  trees: z.int().nonnegative(),
  parts: ArchivePartsSchema,
  total: BytesSchema,
  /** The Archive plus the bundles that wait beside it until they are zipped. */
  needed: BytesSchema,
  /** On the disk that holds the app's data. */
  free: BytesSchema,
  /** Attachments whose original is gone from disk. */
  missingAttachments: z.int().nonnegative(),
})

export type ArchiveContents = z.infer<typeof ArchiveContentsSchema>

export function spaceNeededFor(bytes: number) {
  return bytes + GIB
}

export function notEnoughSpace(needed: number, free: number) {
  return `saving the Archive needs ${formatSize(spaceNeededFor(needed))} free, with ${formatSize(GIB)} to spare, and only ${formatSize(free)} is free. Save it to another drive, or free up space.`
}

export function archiveFits(bytes: number, free: number) {
  return spaceNeededFor(bytes) <= free
}
