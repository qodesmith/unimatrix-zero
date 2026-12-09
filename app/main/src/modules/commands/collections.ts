import type {HandlerDeps, Handlers} from './handlers'

import {NotFoundError} from './not-found'

type CollectionCommand = `collection.${string}` | 'trees.move-to-collection'

const COLLECTION_GONE = 'That Collection no longer exists.'

function collectionFound<T>(value: T | null): T {
  if (value === null) throw new NotFoundError(COLLECTION_GONE)

  return value
}

function publishCollections({trees, publish}: HandlerDeps) {
  publish({type: 'COLLECTIONS_CHANGED', collections: trees.collections.list()})
}

function publishTrees(treeIds: string[], {trees, publish}: HandlerDeps) {
  for (const treeId of treeIds) {
    const tree = trees.get(treeId)

    if (tree) publish({type: 'TREE_CHANGED', tree})
  }
}

export const collectionHandlers = {
  'collection.create': ({name}, deps) => {
    const collection = deps.trees.collections.create(name, deps.now())
    publishCollections(deps)

    return collection
  },

  'collection.rename': ({collectionId, name}, deps) => {
    const collection = collectionFound(
      deps.trees.collections.rename(collectionId, name)
    )

    publishCollections(deps)

    return collection
  },

  'collection.delete': ({collectionId}, deps) => {
    const treeIds = collectionFound(deps.trees.collections.delete(collectionId))

    publishCollections(deps)
    publishTrees(treeIds, deps)

    return {}
  },

  'trees.move-to-collection': ({treeIds, collectionId}, deps) => {
    publishTrees(
      collectionFound(deps.trees.collections.moveTrees(treeIds, collectionId)),
      deps
    )

    return {}
  },
} satisfies Pick<Handlers, Extract<keyof Handlers, CollectionCommand>>
