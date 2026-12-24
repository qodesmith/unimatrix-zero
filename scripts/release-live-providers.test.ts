import {afterEach, describe, expect, it, vi} from 'vitest'

import {connectAll, providerIn, requireReply} from './release-live-providers.ts'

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

describe('connectAll', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('saves after each sign-in, before it waits for the next Provider', async () => {
    vi.stubGlobal('Bun', {sleep: async () => Promise.resolve()})

    const models = {
      claude: [{id: 'large', isDefault: true}],
      chatgpt: [{id: 'large', isDefault: true}],
    }

    const looks = [
      {claude: 'not-connected', chatgpt: 'not-connected'},
      {claude: 'ready', chatgpt: 'not-connected'},
      {claude: 'ready', chatgpt: 'not-connected'},
      {claude: 'ready', chatgpt: 'ready'},
    ].map(({claude, chatgpt}) => ({
      providers: [
        {provider: 'claude', status: claude},
        {provider: 'chatgpt', status: chatgpt},
      ],
      models,
    }))

    let looked = 0
    const savedAfterLook: number[] = []

    await connectAll(
      {evaluate: async () => Promise.resolve(looks[looked++] ?? null)},
      () => {
        savedAfterLook.push(looked)
      }
    )

    expect(savedAfterLook).toEqual([2, 4])
  })
})

describe('requireReply', () => {
  it('accepts a complete Reply, whose failure is null', async () => {
    const reply = {
      status: 'complete',
      content: [{type: 'text', text: 'HERON'}],
      failure: null,
    }

    const tree = {id: 'tree'}

    const page = {
      evaluate: async (script: string) => {
        if (script.includes('subscribe')) {
          return Promise.resolve({
            providers: [{provider: 'claude', status: 'ready'}],
            models: {claude: [{id: 'large', isDefault: true}], chatgpt: []},
          })
        }

        const value = script.includes('tree.turns') ? {replies: [reply]} : tree

        return Promise.resolve({ok: true, value})
      },
    }

    await expect(
      requireReply(page, 'claude', () => {
        throw new Error('nobody signed in')
      })
    ).resolves.toBeUndefined()
  })
})
