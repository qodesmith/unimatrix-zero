import type {OpenTree} from '@uz/contract/commands'

import {Store, useSelector} from '@tanstack/react-store'
import {useEffect} from 'react'

const NO_TREE: OpenTree = {treeId: null, chatOpen: false}

/**
 * What only the window knows about the open Tree, for a Report: the Report
 * dialog and the recorder of the window's own errors, both outside the canvas,
 * read it.
 */
const openTree = new Store<OpenTree>(NO_TREE)

/**
 * Call it when a Tree is chosen, before its canvas renders: a canvas that
 * throws on its first render never runs its effects.
 */
export function setOpenTreeForReports(treeId: string) {
  openTree.setState(current =>
    current.treeId === treeId ? current : {treeId, chatOpen: false}
  )
}

/**
 * A canvas's effects can run after another Tree is chosen, so they leave the
 * store alone once it names that Tree.
 */
function changeFromCanvas(
  treeId: string,
  change: (current: OpenTree) => OpenTree
) {
  openTree.setState(current =>
    current.treeId === null || current.treeId === treeId
      ? change(current)
      : current
  )
}

/**
 * The canvas names its Tree too: one deleted and then restored comes back
 * without being chosen again.
 */
export function useTreeOpenForReports(treeId: string) {
  useEffect(() => {
    changeFromCanvas(treeId, current => ({...current, treeId}))

    return () => changeFromCanvas(treeId, () => NO_TREE)
  }, [treeId])
}

/** The canvas says whether chat mode is open, until it goes. */
export function useChatOpenForReports(treeId: string, chatOpen: boolean) {
  useEffect(() => {
    changeFromCanvas(treeId, current => ({...current, chatOpen}))

    return () =>
      changeFromCanvas(treeId, current => ({...current, chatOpen: false}))
  }, [treeId, chatOpen])
}

export function openTreeNow(): OpenTree {
  return openTree.state
}

export function useOpenTree(): OpenTree {
  return useSelector(openTree, state => state)
}
