import type {ProviderStatus} from '@uz/contract/providers'

import {useSelector} from '@tanstack/react-store'

import {useConnectionsStore} from './use-connections'

export type KnownCapabilities = Pick<ProviderStatus, 'provider'> & {
  capabilities: NonNullable<ProviderStatus['capabilities']>
}

/** Each connected Provider whose host has started this launch. */
export function knownCapabilities(
  statuses: ProviderStatus[]
): KnownCapabilities[] {
  return statuses.flatMap(({provider, capabilities}) =>
    capabilities === null ? [] : [{provider, capabilities}]
  )
}

export function useProviderCapabilities(): KnownCapabilities[] {
  return knownCapabilities(
    useSelector(useConnectionsStore(), state => state.statuses)
  )
}
