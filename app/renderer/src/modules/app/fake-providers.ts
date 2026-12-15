import type {Account, ProviderStatus} from '@uz/contract/providers'

import {CAPABILITIES} from '#modules/test-providers/main'

export function fakeProviders(
  account: Account,
  {firstLaunch = false, noSandbox = false}
): ProviderStatus[] {
  return [
    {
      provider: 'claude',
      status: firstLaunch ? 'not-connected' : 'ready',
      account: firstLaunch ? null : account,
      capabilities: firstLaunch ? null : CAPABILITIES.claude,
      sandbox: noSandbox
        ? {available: false, reason: 'not-on-this-platform'}
        : null,
      signedOutBy: null,
      program: null,
    },
    {
      provider: 'chatgpt',
      status: 'not-connected',
      account: null,
      capabilities: null,
      sandbox: null,
      signedOutBy: null,
      program: null,
    },
  ]
}
