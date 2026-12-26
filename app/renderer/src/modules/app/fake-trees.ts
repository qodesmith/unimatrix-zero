import type {Answers} from '#modules/test-main/main'
import type {AppEvent} from '@uz/contract/events'
import type {SearchHit} from '@uz/contract/search'
import type {Collection, Tree} from '@uz/contract/trees'

export interface FakeSearch {
  searchHits?: SearchHit[]
}

interface FakeTreesInput extends FakeSearch {
  collections: Collection[]
  trees: Tree[]
  publish: (event: AppEvent) => void
}

const GONE = {ok: false, error: {code: 'not-found', message: 'Gone'}} as const

export function fakeTrees({
  collections,
  trees,
  publish,
  searchHits = [],
}: FakeTreesInput): Answers {
  function listChanged() {
    publish({type: 'COLLECTIONS_CHANGED', collections: [...collections]})
  }

  function changeTrees(treeIds: string[], fields: Partial<Tree>) {
    for (const [index, tree] of trees.entries()) {
      if (treeIds.includes(tree.id)) {
        trees[index] = {...tree, ...fields}
        publish({type: 'TREE_CHANGED', tree: trees[index]})
      }
    }
  }

  function moveTrees(treeIds: string[], collectionId: string | null) {
    changeTrees(
      treeIds.filter(
        id => trees.find(tree => tree.id === id)?.collectionId !== collectionId
      ),
      {collectionId}
    )
  }

  function collectionIndex(id: string) {
    return collections.findIndex(collection => collection.id === id)
  }

  return {
    'search.trees': () => ({ok: true, value: {hits: searchHits}}),
    'trees.use-global-permission-mode': ({treeIds}) => {
      changeTrees(treeIds, {permissionMode: null})

      return {ok: true, value: {}}
    },
    'trees.delete': ({treeIds}) => {
      const gone = trees.filter(tree => treeIds.includes(tree.id))

      if (gone.length === 0) return GONE

      for (const tree of gone) {
        trees.splice(trees.indexOf(tree), 1)
        publish({type: 'TREE_DELETED', treeId: tree.id})
      }

      return {ok: true, value: {}}
    },
    'trees.move-to-collection': ({treeIds, collectionId}) => {
      if (collectionId !== null && collectionIndex(collectionId) === -1) {
        return GONE
      }

      moveTrees(treeIds, collectionId)

      return {ok: true, value: {}}
    },
    'collection.create': ({name}) => {
      const collection = {
        id: crypto.randomUUID(),
        name,
        createdAt: new Date().toISOString(),
      }

      collections.push(collection)
      listChanged()

      return {ok: true, value: collection}
    },
    'collection.rename': ({collectionId, name}) => {
      const index = collectionIndex(collectionId)
      const found = collections[index]

      if (!found) return GONE

      const collection = {...found, name}

      collections[index] = collection
      listChanged()

      return {ok: true, value: collection}
    },
    'collection.delete': ({collectionId}) => {
      const index = collectionIndex(collectionId)

      if (index === -1) return GONE

      collections.splice(index, 1)
      moveTrees(
        trees.flatMap(tree =>
          tree.collectionId === collectionId ? [tree.id] : []
        ),
        null
      )
      listChanged()

      return {ok: true, value: {}}
    },
  }
}
