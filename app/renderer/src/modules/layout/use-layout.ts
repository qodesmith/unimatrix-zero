import type {LayoutStore} from './layout-store'
import type {Layout, LayoutUpdate} from '@uz/contract/layout'

import {bridge} from '#modules/bridge/main'
import {useSelector} from '@tanstack/react-store'
import {createContext, use, useCallback} from 'react'

export const LayoutStoreContext = createContext<LayoutStore | null>(null)

function useLayoutStore() {
  const store = use(LayoutStoreContext)

  if (!store) throw new Error('useLayout needs <LayoutProvider> above it')

  return store
}

/** Renders again only when `same` says that what `select` returns has changed. */
export function useLayout<T>(
  select: (layout: Layout) => T,
  same?: (a: T, b: T) => boolean
): T {
  return useSelector(useLayoutStore().store, select, {compare: same})
}

/** Read when called, for a handler, so its component follows no change in it. */
export function useReadLayout() {
  const {store} = useLayoutStore()

  return useCallback(() => store.state, [store])
}

export function useUpdateLayout() {
  const layout = useLayoutStore()

  return useCallback(
    async (changes: LayoutUpdate) =>
      layout.update(changes, async () =>
        bridge().send({type: 'layout.update', changes})
      ),
    [layout]
  )
}
