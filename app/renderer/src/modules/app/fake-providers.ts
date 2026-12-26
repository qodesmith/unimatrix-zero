import type {Account} from '@uz/contract/providers'

import {providerStatus} from '#modules/test-main/main'

export function fakeProviders(
  account: Account,
  {firstLaunch = false, noSandbox = false}
) {
  return [
    providerStatus('claude', {
      status: firstLaunch ? 'not-connected' : 'ready',
      account: firstLaunch ? null : account,
      sandbox: noSandbox
        ? {available: false, reason: 'not-on-this-platform'}
        : null,
    }),
    providerStatus('chatgpt', {status: 'not-connected'}),
  ]
}
