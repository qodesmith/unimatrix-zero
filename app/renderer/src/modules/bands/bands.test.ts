import type {Band} from './bands'
import type {ProviderStatus} from '@uz/contract/providers'

import {CAPABILITIES} from '#modules/test-providers/main'
import {expect, it} from 'vitest'

import {bandOf, wordsOf} from './bands'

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

it.each([
  [
    {kind: 'offline'},
    'You’re offline.',
    'Sending waits for the connection. Browsing, search, Exports and Archives still work.',
  ],
  [
    {kind: 'signed-out', provider: 'chatgpt'},
    'ChatGPT needs you to sign in again.',
    'Sign-ins expire every few weeks. Nothing is lost.',
  ],
  [
    {kind: 'restarting', provider: 'claude'},
    'Claude stopped unexpectedly and is starting again.',
    'Sending waits until it’s ready.',
  ],
] satisfies [Band, string, string][])(
  'says what %o means and what to expect',
  (band, headline, detail) => {
    expect(wordsOf(band)).toMatchObject({headline, detail})
  }
)
