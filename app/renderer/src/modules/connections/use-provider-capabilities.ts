import type {ProviderStatus} from '@uz/contract/providers'

import {useSelector} from '@tanstack/react-store'

import {useConnectionsStore} from './use-connections'

export type KnownCapabilities = Pick<ProviderStatus, 'provider'> & {
  capabilities: NonNullable<ProviderStatus['capabilities']>
}

/**
 * Each connected Provider whose host has started this launch, with what it can
 * do.
 */
export function useProviderCapabilities(): KnownCapabilities[] {
  const statuses = useSelector(useConnectionsStore(), state => state.statuses)

  return statuses.flatMap(({provider, capabilities}) =>
    capabilities === null ? [] : [{provider, capabilities}]
  )
}
