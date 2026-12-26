import type {Command} from '@uz/contract/commands'
import type {Collection} from '@uz/contract/trees'

import {bridge} from '#modules/bridge/main'
import {setOpenTreeForReports} from '#modules/reports/main'
import {useSelector} from '@tanstack/react-store'
import {useEffect, useState} from 'react'

import {applyEvent, sortTrees} from './apply-event'
import {createTreesStore} from './trees-context'

/**
 * Main answers and sends on one ordered channel, so earlier events are already
 * in the `tree.list` answer.
 */
export function useTrees() {
  // oxlint-disable-next-line react/hook-use-state -- created once and never replaced
  const [store] = useState(createTreesStore)
  const trees = useSelector(store)
  const [collections, setCollections] = useState<Collection[]>([])
  const [listed, setListed] = useState(false)
  const [openTreeId, setOpenTreeId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [searchMark, setSearchMark] = useState<{
    treeId: string
    turnId: string
    query: string
    sequence: number
  } | null>(null)

  const [renamingCollectionId, setRenamingCollectionId] = useState<
    string | null
  >(null)

  // Kept on close, so the Tree panel keeps its Tree while it slides out.
  const [panel, setPanel] = useState<{treeId: string; open: boolean} | null>(
    null
  )

  useEffect(() => {
    const unsubscribe = bridge().subscribe(event => {
      store.setState(current => applyEvent(current, event))

      if (event.type === 'COLLECTIONS_CHANGED') {
        setCollections(event.collections)
      }
    })

    async function load() {
      const outcome = await bridge().send({type: 'tree.list'})

      if (outcome.ok) {
        store.setState(() => sortTrees(outcome.value.trees))
        setCollections(outcome.value.collections)
        setListed(true)
      } else {
        setError(outcome.error.message)
      }
    }

    void load()

    return unsubscribe
  }, [store])

  const openTree = trees.find(tree => tree.id === openTreeId) ?? null
  const panelTree = trees.find(tree => tree.id === panel?.treeId) ?? null
  const failureInOpenTree = openTree?.unseenFailure === true

  useEffect(() => {
    if (openTreeId !== null && failureInOpenTree) {
      void bridge().send({type: 'tree.open', treeId: openTreeId})
    }
  }, [openTreeId, failureInOpenTree])

  async function run<C extends Command>(command: C) {
    const outcome = await bridge().send(command)
    setError(outcome.ok ? null : outcome.error.message)

    return outcome.ok ? outcome.value : null
  }

  function show(treeId: string) {
    setOpenTreeForReports(treeId)
    setOpenTreeId(treeId)
  }

  async function open(treeId: string) {
    const tree = await run({type: 'tree.open', treeId})

    if (tree) {
      show(tree.id)
      setSearchMark(null)
    }
  }

  async function openFromSearch(
    treeId: string,
    turnId: string | null,
    query: string
  ) {
    const tree = await run({type: 'tree.open', treeId})

    if (!tree) return

    show(tree.id)
    setSearchMark(was =>
      turnId === null
        ? null
        : {treeId, turnId, query, sequence: (was?.sequence ?? 0) + 1}
    )
  }

  async function create() {
    const tree = await run({type: 'tree.create'})

    if (tree) show(tree.id)
  }

  async function rename(treeId: string, title: string) {
    await run({type: 'tree.rename', treeId, title})
  }

  async function createCollection(name: string) {
    const collection = await run({type: 'collection.create', name})

    if (collection) setRenamingCollectionId(collection.id)
  }

  async function renameCollection(collectionId: string, name: string) {
    await run({type: 'collection.rename', collectionId, name})
  }

  async function deleteCollection(collectionId: string) {
    await run({type: 'collection.delete', collectionId})
  }

  async function moveToCollection(
    treeIds: readonly string[],
    collectionId: string | null
  ) {
    await run({
      type: 'trees.move-to-collection',
      treeIds: [...treeIds],
      collectionId,
    })
  }

  return {
    store,
    trees,
    collections,
    renamingCollectionId,
    setRenamingCollectionId,
    panel: {tree: panelTree, open: panel?.open === true},
    showPanel: (treeId: string) => setPanel({treeId, open: true}),
    closePanel: () => setPanel(current => current && {...current, open: false}),
    hasTrees: trees.length > 0 ? true : listed ? false : null,
    openTree,
    searchMark: searchMark?.treeId === openTreeId ? searchMark : null,
    error,
    open,
    openFromSearch,
    create,
    rename,
    createCollection,
    renameCollection,
    deleteCollection,
    moveToCollection,
  }
}
