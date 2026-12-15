import type {ReplyHosts} from './types'
import type {ProviderId} from '@uz/contract/providers'

import {PROVIDER_NAMES} from '@uz/contract/providers'

/** Says how to free a Provider that can't take a Reply now. */
function refuseUnfit(hosts: ReplyHosts, provider: ProviderId, to: string) {
  const name = PROVIDER_NAMES[provider]

  if (hosts.signedOut(provider)) {
    throw new Error(`Sign in to ${name} again to ${to}.`)
  }

  if (hosts.wontStart(provider)) {
    throw new Error(`Download ${name} again to ${to}.`)
  }
}

export function refuseUnsendable(
  hosts: ReplyHosts,
  provider: ProviderId,
  continuing: boolean
) {
  refuseUnfit(hosts, provider, 'send')

  if (!hosts.ready(provider)) {
    throw new Error(
      continuing
        ? `Connect ${PROVIDER_NAMES[provider]} to continue this Thread.`
        : 'Connect a Provider to send a Prompt.'
    )
  }
}

export function refuseUnretryable(hosts: ReplyHosts, provider: ProviderId) {
  refuseUnfit(hosts, provider, 'retry')

  if (!hosts.ready(provider)) {
    throw new Error(`Connect ${PROVIDER_NAMES[provider]} to retry.`)
  }
}
