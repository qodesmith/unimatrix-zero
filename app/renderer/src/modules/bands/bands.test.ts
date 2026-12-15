import type {ProviderStatus} from '@uz/contract/providers'

import {CAPABILITIES} from '#modules/test-providers/main'
import {expect, it} from 'vitest'

import {bandOf} from './bands'

const account = {email: 'sam@example.com', plan: 'Max'}

function statuses(
  claude: ProviderStatus['status'],
  chatgpt: ProviderStatus['status'] = 'ready'
): ProviderStatus[] {
  return [
    {
      provider: 'claude',
      status: claude,
      account: claude === 'not-connected' ? null : account,
      capabilities: CAPABILITIES.claude,
      sandbox: null,
    },
    {
      provider: 'chatgpt',
      status: chatgpt,
      account: chatgpt === 'not-connected' ? null : account,
      capabilities: CAPABILITIES.chatgpt,
      sandbox: null,
    },
  ]
}

it('shows no band while online with every connected Provider ready or starting at launch', () => {
  expect(bandOf(true, statuses('ready', 'starting'))).toBeNull()
  expect(bandOf(true, statuses('not-connected', 'ready'))).toBeNull()
})

it('shows the worst problem only: offline over a sign-in, a sign-in over a restart', () => {
  expect(bandOf(false, statuses('signed-out', 'restarting'))).toEqual({
    kind: 'offline',
  })
  expect(bandOf(true, statuses('restarting', 'signed-out'))).toEqual({
    kind: 'signed-out',
    provider: 'chatgpt',
  })
  expect(bandOf(true, statuses('restarting'))).toEqual({
    kind: 'restarting',
    provider: 'claude',
  })
})
