import type {Draft, DraftKey, Drafts} from './drafts'
import type {TreeIndex} from './tree'

import {Store, useSelector} from '@tanstack/react-store'
import {createContext, use, useCallback, useLayoutEffect, useState} from 'react'

import {
  EMPTY_DRAFT,
  holdsPrompt,
  NO_DRAFTS,
  reconcileDrafts,
  withDraft,
} from './drafts'

type DraftsStore = Store<Drafts>

export const DraftsContext = createContext<DraftsStore | null>(null)

export function useNewDraftsStore(index: TreeIndex): DraftsStore {
  // oxlint-disable-next-line react/hook-use-state -- created once and never replaced
  const [store] = useState(
    () => new Store<Drafts>(reconcileDrafts(NO_DRAFTS, index))
  )

  useLayoutEffect(() => {
    store.setState(drafts => reconcileDrafts(drafts, index))
  }, [store, index])

  return store
}

function useDraftsStore() {
  const store = use(DraftsContext)

  if (!store) throw new Error('Drafts are kept inside <Canvas> only')

  return store
}

export function useDraft(at: DraftKey) {
  const store = useDraftsStore()
  const draft = useSelector(store, ({byInput}) => byInput.get(at))

  const setDraft = useCallback(
    (next: Draft) => {
      store.setState(drafts => withDraft(drafts, at, next))
    },
    [store, at]
  )

  return {draft: draft ?? EMPTY_DRAFT, setDraft}
}

export function useHoldsPrompt(at: DraftKey) {
  return useSelector(useDraftsStore(), ({byInput}) =>
    holdsPrompt(byInput.get(at))
  )
}
