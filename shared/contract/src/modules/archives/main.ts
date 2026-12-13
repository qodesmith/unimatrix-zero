import {GIB, formatSize} from '#modules/sizes/main'
import {z} from 'zod'

export const ARCHIVE_EXTENSION = '.uzarchive'

const Bytes = z.number().int().nonnegative()

export const ArchiveTargetSchema = z.discriminatedUnion('kind', [
  z.strictObject({kind: z.literal('tree'), treeId: z.uuid()}),
  z.strictObject({kind: z.literal('everything')}),
])

export type ArchiveTarget = z.infer<typeof ArchiveTargetSchema>

/** The order the Archive dialog lists them in. */
export const ARCHIVE_PARTS = [
  'turns',
  'attachments',
  'treeFiles',
  'providerSessions',
  'appData',
] as const

export type ArchivePart = (typeof ARCHIVE_PARTS)[number]

/** `appData` (Settings, the library and Themes) is null for one Tree. */
export const ArchiveContentsSchema = z.strictObject({
  name: z.string().min(1),
  trees: z.int().nonnegative(),
  parts: z.strictObject({
    turns: Bytes,
    attachments: Bytes,
    treeFiles: Bytes,
    providerSessions: Bytes,
    appData: Bytes.nullable(),
  }) satisfies z.ZodType<Record<ArchivePart, number | null>>,
  total: Bytes,
  /** The Archive plus the bundles that wait beside it until they are zipped. */
  needed: Bytes,
  /** On the disk that holds the app's data. */
  free: Bytes,
})

export type ArchiveContents = z.infer<typeof ArchiveContentsSchema>

export function spaceNeededFor(bytes: number) {
  return bytes + GIB
}

export function notEnoughSpace(needed: number, free: number) {
  return `saving the Archive needs ${formatSize(spaceNeededFor(needed))} free, with 1 GiB to spare, and only ${formatSize(free)} is free. Save it to another drive, or free up space.`
}

export function archiveFits(bytes: number, free: number) {
  return spaceNeededFor(bytes) <= free
}
