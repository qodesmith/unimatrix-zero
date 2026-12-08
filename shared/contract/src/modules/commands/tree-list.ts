import {
  CollectionNameSchema,
  CollectionSchema,
  TreeSchema,
} from '#modules/trees/main'
import {z} from 'zod'

/** The sidebar's list: every Tree and Collection. */
const TreeListCommand = z.strictObject({
  type: z.literal('tree.list'),
})

export const TreeListResult = z.strictObject({
  trees: z.array(TreeSchema),
  collections: z.array(CollectionSchema),
})

/** Trees already gone are skipped. */
const TreesDeleteCommand = z.strictObject({
  type: z.literal('trees.delete'),
  treeIds: z.array(z.uuid()).min(1),
})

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

export const TREE_LIST_COMMANDS = [
  TreeListCommand,
  TreesDeleteCommand,
  CollectionCreateCommand,
  CollectionRenameCommand,
  CollectionDeleteCommand,
  TreesMoveToCollectionCommand,
] as const

const Done = z.strictObject({})

export const TREE_LIST_RESULTS = {
  'tree.list': TreeListResult,
  'trees.delete': Done,
  'collection.create': CollectionSchema,
  'collection.rename': CollectionSchema,
  'collection.delete': Done,
  'trees.move-to-collection': Done,
} as const
