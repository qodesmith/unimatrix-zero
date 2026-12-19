import type {ReportRequest} from '@uz/contract/commands'

import {Store, useSelector} from '@tanstack/react-store'
import {useEffect} from 'react'

type OpenTree = Pick<ReportRequest, 'treeId' | 'chatOpen'>

const NO_TREE: OpenTree = {treeId: null, chatOpen: false}

/**
 * What only the window knows about the open Tree, for a Report: the canvas says
 * it, and the Report dialog, which opens from outside the canvas, reads it.
 */
const openTree = new Store<OpenTree>(NO_TREE)

/** The canvas says which Tree it shows, until it goes. */
export function useTreeOpenForReports(treeId: string) {
  useEffect(() => {
    openTree.setState(current => ({...current, treeId}))

    return () => openTree.setState(() => NO_TREE)
  }, [treeId])
}

/** The canvas says whether chat mode is open, until it goes. */
export function useChatOpenForReports(chatOpen: boolean) {
  useEffect(() => {
    openTree.setState(current => ({...current, chatOpen}))

    return () => openTree.setState(current => ({...current, chatOpen: false}))
  }, [chatOpen])
}

export function useOpenTree(): OpenTree {
  return useSelector(openTree, state => state)
}
