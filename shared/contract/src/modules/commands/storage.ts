import {
  StorageFigureSchema,
  StorageOverviewSchema,
  StorageTargetSchema,
} from '#modules/storage/main'
import {z} from 'zod'

/** What deleting the target frees: only data nothing else uses. */
const StorageFigureCommand = z.strictObject({
  type: z.literal('storage.figure'),
  target: StorageTargetSchema,
})

const StorageOverviewCommand = z.strictObject({
  type: z.literal('storage.overview'),
})

const StorageRevealCommand = z.strictObject({
  type: z.literal('storage.reveal'),
  treeId: z.uuid(),
})

export const STORAGE_COMMANDS = [
  StorageFigureCommand,
  StorageOverviewCommand,
  StorageRevealCommand,
] as const

export const STORAGE_RESULTS = {
  'storage.figure': StorageFigureSchema,
  'storage.overview': StorageOverviewSchema,
  'storage.reveal': z.strictObject({}),
} as const
