import {FileManagerSchema} from '#modules/tree-files/main'
import {z} from 'zod'

const Bytes = z.number().int().nonnegative()

/** The order Settings → Storage lists them in. */
export const STORAGE_CATEGORIES = [
  'messages',
  'providerSessions',
  'attachments',
  'extractions',
  'fileHistory',
  'largeFiles',
  'workingCopies',
] as const

export type StorageCategory = (typeof STORAGE_CATEGORIES)[number]

const StorageBreakdownSchema = z.strictObject({
  messages: Bytes,
  providerSessions: Bytes,
  attachments: Bytes,
  extractions: Bytes,
  fileHistory: Bytes,
  largeFiles: Bytes,
  workingCopies: Bytes,
}) satisfies z.ZodType<Record<StorageCategory, number>>

export type StorageBreakdown = z.infer<typeof StorageBreakdownSchema>

/** Deleting a Prompt deletes its Branch: it and everything below it. */
export const StorageTargetSchema = z.discriminatedUnion('kind', [
  z.strictObject({kind: z.literal('trees'), treeIds: z.array(z.uuid()).min(1)}),
  z.strictObject({
    kind: z.literal('branch'),
    treeId: z.uuid(),
    promptId: z.uuid(),
  }),
])

export type StorageTarget = z.infer<typeof StorageTargetSchema>

export const StorageFigureSchema = z.strictObject({bytes: Bytes})

const TreeStorageSchema = z.strictObject({
  treeId: z.uuid(),
  title: z.string().nullable(),
  bytes: Bytes,
  breakdown: StorageBreakdownSchema,
})

export type TreeStorage = z.infer<typeof TreeStorageSchema>

/** `trees` is largest first; `fileManager` names Reveal. */
export const StorageOverviewSchema = z.strictObject({
  total: Bytes,
  free: Bytes,
  trees: z.array(TreeStorageSchema),
  fileManager: FileManagerSchema,
})

export type StorageOverview = z.infer<typeof StorageOverviewSchema>
