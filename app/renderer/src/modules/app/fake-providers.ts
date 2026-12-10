import type {Account, ProviderStatus} from '@uz/contract/providers'

import {CAPABILITIES} from '#modules/test-providers/main'

/** Claude is connected unless it's the first launch; ChatGPT never is. */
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
      sandbox: noSandbox ? {available: false, reason: 'none-here'} : null,
    },
    {
      provider: 'chatgpt',
      status: 'not-connected',
      account: null,
      capabilities: null,
      sandbox: null,
    },
  ]
}
