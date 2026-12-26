import type {ProviderStatus} from '@uz/contract/providers'

import {useConnectionsState} from './use-connections'

export type KnownCapabilities = Pick<ProviderStatus, 'provider'> & {
  capabilities: NonNullable<ProviderStatus['capabilities']>
}

export function knownCapabilities(
  statuses: ProviderStatus[]
): KnownCapabilities[] {
  return statuses.flatMap(({provider, capabilities}) =>
    capabilities === null ? [] : [{provider, capabilities}]
  )
}

export function useProviderCapabilities(): KnownCapabilities[] {
  return knownCapabilities(useConnectionsState(state => state.statuses))
}
