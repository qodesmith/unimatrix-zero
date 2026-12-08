import {CollectionNameSchema, CollectionSchema} from '#modules/trees/main'
import {z} from 'zod'

const CollectionCreateCommand = z.strictObject({
  type: z.literal('collection.create'),
  name: CollectionNameSchema,
})

const CollectionRenameCommand = z.strictObject({
  type: z.literal('collection.rename'),
  collectionId: z.uuid(),
  name: CollectionNameSchema,
})

/** Its Trees go back to the top level. */
const CollectionDeleteCommand = z.strictObject({
  type: z.literal('collection.delete'),
  collectionId: z.uuid(),
})

/** A null `collectionId` puts the Trees back at the top level. */
const TreesMoveToCollectionCommand = z.strictObject({
  type: z.literal('trees.move-to-collection'),
  treeIds: z.array(z.uuid()).min(1),
  collectionId: z.uuid().nullable(),
})

export const COLLECTION_COMMANDS = [
  CollectionCreateCommand,
  CollectionRenameCommand,
  CollectionDeleteCommand,
  TreesMoveToCollectionCommand,
] as const

const Done = z.strictObject({})

export const COLLECTION_RESULTS = {
  'collection.create': CollectionSchema,
  'collection.rename': CollectionSchema,
  'collection.delete': Done,
  'trees.move-to-collection': Done,
} as const
