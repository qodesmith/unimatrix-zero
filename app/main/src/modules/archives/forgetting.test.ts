import type {HostCommand} from '@uz/contract/host'
import type {ProviderId} from '@uz/contract/providers'

import {fromPartial} from '@total-typescript/shoehorn'
import {describe, expect, it} from 'vitest'

import {createForgetting} from './forgetting'

function hosts(up: ProviderId[]) {
  const sent: {provider: ProviderId; command: HostCommand}[] = []

  const forgetting = createForgetting({
    ready: provider => up.includes(provider),
    send: (provider, command) => {
      sent.push({provider, command})
    },
    vendorProgramFor: () => fromPartial({configDir: '/config'}),
  })

  return {sent, forgetting, up}
}

describe('forgetting the sessions a Restore replaced', () => {
  it('tells each running host at once, and one that isn’t up yet as soon as it is, once', () => {
    const {sent, forgetting, up} = hosts(['claude'])

    forgetting.forget([
      {provider: 'claude', sessionId: 'claude-1'},
      {provider: 'chatgpt', sessionId: 'thread-1'},
      {provider: 'chatgpt', sessionId: 'thread-2'},
    ])

    expect(sent).toMatchObject([
      {
        provider: 'claude',
        command: {type: 'session.forget', sessionIds: ['claude-1']},
      },
    ])

    up.push('chatgpt')
    forgetting.hostReady('chatgpt')
    forgetting.hostReady('chatgpt')

    expect(sent).toMatchObject([
      {provider: 'claude'},
      {
        provider: 'chatgpt',
        command: {type: 'session.forget', sessionIds: ['thread-1', 'thread-2']},
      },
    ])
    expect(sent).toHaveLength(2)
  })
})
