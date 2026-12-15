import {BytesSchema, GIB} from '#modules/sizes/main'
import {FileManagerSchema} from '#modules/tree-files/main'
import {z} from 'zod'

/** The order Settings → Storage lists them in. */
export const STORAGE_CATEGORIES = [
  'turns',
  'providerSessions',
  'attachments',
  'extractions',
  'fileHistory',
  'largeFiles',
  'workingCopies',
] as const

export type StorageCategory = (typeof STORAGE_CATEGORIES)[number]

const StorageBreakdownSchema = z.strictObject({
  turns: BytesSchema,
  providerSessions: BytesSchema,
  attachments: BytesSchema,
  extractions: BytesSchema,
  fileHistory: BytesSchema,
  largeFiles: BytesSchema,
  workingCopies: BytesSchema,
}) satisfies z.ZodType<Record<StorageCategory, number>>

export type StorageBreakdown = z.infer<typeof StorageBreakdownSchema>

/** Deleting a Prompt deletes it and everything below it. */
export const StorageTargetSchema = z.discriminatedUnion('kind', [
  z.strictObject({kind: z.literal('trees'), treeIds: z.array(z.uuid()).min(1)}),
  z.strictObject({
    kind: z.literal('prompt'),
    treeId: z.uuid(),
    promptId: z.uuid(),
  }),
])

export type StorageTarget = z.infer<typeof StorageTargetSchema>

export const StorageFigureSchema = z.strictObject({bytes: BytesSchema})

const TreeStorageSchema = z.strictObject({
  treeId: z.uuid(),
  title: z.string().nullable(),
  bytes: BytesSchema,
  breakdown: StorageBreakdownSchema,
})

export type TreeStorage = z.infer<typeof TreeStorageSchema>

/** `trees` is largest first; `fileManager` names Reveal. */
export const StorageOverviewSchema = z.strictObject({
  total: BytesSchema,
  free: BytesSchema,
  trees: z.array(TreeStorageSchema),
  fileManager: FileManagerSchema,
})

export type StorageOverview = z.infer<typeof StorageOverviewSchema>

/** Low below the smaller of these: 5 GiB, or 5% of the disk. */
export const LOW_DISK_BYTES = 5 * GIB

export const LOW_DISK_SHARE = 0.05

export const CRITICAL_DISK_BYTES = GIB

/**
 * The worst of the app's disk and every Linked folder's disk; `free` is what
 * the worst one has left.
 */
export const DiskSpaceSchema = z.discriminatedUnion('level', [
  z.strictObject({level: z.literal('ok')}),
  z.strictObject({
    level: z.enum(['low', 'critical']),
    free: BytesSchema,
  }),
])

export type DiskSpace = z.infer<typeof DiskSpaceSchema>
