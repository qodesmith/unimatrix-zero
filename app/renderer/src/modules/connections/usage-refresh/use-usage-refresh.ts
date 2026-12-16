import type {ProviderId} from '@uz/contract/providers'

import {useSelector} from '@tanstack/react-store'
import {useCallback} from 'react'

import {withUsageRefresh} from '../cards'
import {useConnectionsStore} from '../use-connections'
import {askToRefresh} from './actions'
import {initialUsageRefresh} from './machine'

/** Shared by every ⟳ for the Provider: a failed one shows on each. */
export function useUsageRefresh(provider: ProviderId) {
  const store = useConnectionsStore()

  const state = useSelector(
    store,
    ({refreshes}) => refreshes[provider] ?? initialUsageRefresh
  )

  const refresh = useCallback(() => {
    function send(event: Parameters<typeof withUsageRefresh>[2]) {
      const before = store.state
      const after = withUsageRefresh(before, provider, event)

      if (after === before) return false

      store.setState(() => after)

      return true
    }

    if (send({type: 'refreshAsked'})) void askToRefresh({provider, send})
  }, [store, provider])

  return {state, refresh}
}
