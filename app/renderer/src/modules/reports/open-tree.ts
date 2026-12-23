import type {OpenTree} from '@uz/contract/commands'

import {Store, useSelector} from '@tanstack/react-store'
import {useEffect} from 'react'

const NO_TREE: OpenTree = {treeId: null, chatOpen: false}

const openTree = new Store<OpenTree>(NO_TREE)

/**
 * Call it before the Tree's canvas renders: a canvas that throws on its first
 * render never runs its effects.
 */
export function setOpenTreeForReports(treeId: string) {
  openTree.setState(current =>
    current.treeId === treeId ? current : {treeId, chatOpen: false}
  )
}

/** A canvas's effects can run after another Tree is chosen: leave that one be. */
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

/** A Tree deleted and then restored comes back without being chosen again. */
export function useTreeOpenForReports(treeId: string) {
  useEffect(() => {
    changeFromCanvas(treeId, current => ({...current, treeId}))

    return () => changeFromCanvas(treeId, () => NO_TREE)
  }, [treeId])
}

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
