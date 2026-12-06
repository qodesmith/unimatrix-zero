import type {Capabilities, ProviderId} from '@uz/contract/providers'

import {useSelector} from '@tanstack/react-store'

import {useConnectionsStore} from './use-connections'

export interface KnownCapabilities {
  provider: ProviderId
  capabilities: Capabilities
}

/** Each Provider whose host has started this launch, with what it can do. */
export function useProviderCapabilities(): KnownCapabilities[] {
  const statuses = useSelector(useConnectionsStore(), state => state.statuses)

  return statuses.flatMap(({provider, capabilities}) =>
    capabilities === null ? [] : [{provider, capabilities}]
  )
}
