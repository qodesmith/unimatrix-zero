import type {ProviderHosts} from '#modules/provider-hosts/main'
import type {HostCommand, SignInRequest} from '@uz/contract/host'
import type {ProviderId} from '@uz/contract/providers'

import {randomUUID} from 'node:crypto'

interface ReadyAsksOptions {
  hosts: Pick<ProviderHosts, 'send'>
  requestFor: (provider: ProviderId) => SignInRequest | null
  onReady: (provider: ProviderId) => void
}

/** What main asks a connected Provider's host each time it's ready. */
export function createReadyAsks({
  hosts,
  requestFor,
  onReady,
}: ReadyAsksOptions) {
  return function askOnReady(provider: ProviderId) {
    const vendorProgram = requestFor(provider)

    if (vendorProgram) {
      const asks: HostCommand[] = [
        {type: 'models.list', vendorProgram},
        {type: 'sandbox.probe', vendorProgram},
        {
          type: 'usage.read',
          requestId: randomUUID(),
          vendorProgram,
          asked: false,
        },
      ]

      for (const command of asks) {
        try {
          hosts.send(provider, command)
        } catch {
          // The next time the host is ready asks again.
        }
      }
    }

    onReady(provider)
  }
}
