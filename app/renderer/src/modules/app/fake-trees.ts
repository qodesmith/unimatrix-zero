import type {Command, CommandOutcome, CommandType} from '@uz/contract/commands'
import type {AppEvent} from '@uz/contract/events'
import type {SearchHit} from '@uz/contract/search'
import type {Collection, Tree} from '@uz/contract/trees'

/** Collections, search, and the commands on several Trees at once. */
export type TreesCommand = Extract<
  Command,
  {type: `collection.${string}` | `trees.${string}` | 'search.trees'}
>

export function isTreesCommand(command: Command): command is TreesCommand {
  return (
    command.type.startsWith('collection.') ||
    command.type.startsWith('trees.') ||
    command.type === 'search.trees'
  )
}

export interface FakeSearch {
  /** What any search finds. */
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
}: FakeTreesInput) {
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

  return function answer(command: TreesCommand): CommandOutcome<CommandType> {
    if (command.type === 'search.trees') {
      return {ok: true, value: {hits: searchHits}}
    }

    if (command.type === 'trees.use-global-permission-mode') {
      changeTrees(command.treeIds, {permissionMode: null})

      return {ok: true, value: {}}
    }

    if (command.type === 'collection.create') {
      const collection = {
        id: crypto.randomUUID(),
        name: command.name,
        createdAt: new Date().toISOString(),
      }

      collections.push(collection)
      listChanged()

      return {ok: true, value: collection}
    }

    if (command.type === 'trees.delete') {
      const gone = trees.filter(tree => command.treeIds.includes(tree.id))

      if (gone.length === 0) return GONE

      for (const tree of gone) {
        trees.splice(trees.indexOf(tree), 1)
        publish({type: 'TREE_DELETED', treeId: tree.id})
      }

      return {ok: true, value: {}}
    }

    const index = collections.findIndex(
      collection => collection.id === command.collectionId
    )

    const found = collections[index]

    if (command.type === 'trees.move-to-collection') {
      if (command.collectionId !== null && !found) return GONE

      moveTrees(command.treeIds, command.collectionId)

      return {ok: true, value: {}}
    }

    if (!found) return GONE

    if (command.type === 'collection.rename') {
      const collection = {...found, name: command.name}

      collections[index] = collection
      listChanged()

      return {ok: true, value: collection}
    }

    collections.splice(index, 1)
    moveTrees(
      trees.flatMap(tree => (tree.collectionId === found.id ? [tree.id] : [])),
      null
    )
    listChanged()

    return {ok: true, value: {}}
  }
}
