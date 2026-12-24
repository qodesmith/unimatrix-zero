import {describe, expect, it} from 'vitest'

import {providerIn} from './release-live-providers.ts'

describe('providerIn', () => {
  it("reads a snapshot from a bundle whose contract is not the checkout's", () => {
    const snapshot = {
      providers: [
        {
          provider: 'claude',
          status: 'ready',
          program: {state: 'download-failed', message: 'No space.'},
        },
      ],
      models: {
        claude: [
          {id: 'small', isDefault: false},
          {id: 'large', isDefault: true},
        ],
        chatgpt: [],
      },
      unknownToTheCheckout: true,
    }

    expect(providerIn(snapshot, 'claude')).toEqual({
      status: 'ready',
      program: {state: 'download-failed', message: 'No space.'},
      model: {id: 'large', isDefault: true},
    })
  })
})
