import type {
  Model,
  ProviderStatus,
  Usage,
  UsageWindow,
} from '@uz/contract/providers'

import {CAPABILITIES} from '#modules/test-providers/main'
import {expect, it} from 'vitest'

import {offerFor, pickModel, wantedOf} from './pick-model'

const account = {email: 'sam@example.com', plan: 'Max'}

function model(id: string, fields: Partial<Model> = {}): Model {
  return {
    id,
    name: id.toUpperCase(),
    isDefault: false,
    resolvesTo: null,
    needsAppUpdate: false,
    ...fields,
  }
}

const claudeModels = [
  model('haiku'),
  model('opus', {isDefault: true, resolvesTo: 'opus-4-7'}),
]

const chatgptModels = [model('gpt-5', {isDefault: true}), model('gpt-5-mini')]

const models = {claude: claudeModels, chatgpt: chatgptModels}

function opus() {
  return {provider: 'claude', model: 'opus-4-7', name: 'OPUS', entry: 'opus'}
}

function gpt5() {
  return {provider: 'chatgpt', model: 'gpt-5', name: 'GPT-5', entry: 'gpt-5'}
}

function recorded(provider: ProviderStatus['provider'], id: string) {
  return {provider, model: id, entry: null}
}

const connected: ProviderStatus[] = [
  {
    provider: 'claude',
    status: 'ready',
    account,
    capabilities: CAPABILITIES.claude,
    sandbox: null,
    signedOutBy: null,
    program: null,
  },
  {
    provider: 'chatgpt',
    status: 'ready',
    account,
    capabilities: CAPABILITIES.chatgpt,
    sandbox: null,
    signedOutBy: null,
    program: null,
  },
]

function only(
  provider: ProviderStatus['provider'],
  status: ProviderStatus['status'],
  withAccount = true
): ProviderStatus[] {
  return connected.map(current =>
    current.provider === provider
      ? {...current, status, account: withAccount ? account : null}
      : current
  )
}

it('starts from the first connected Provider’s default when nothing is wanted', () => {
  const pick = pickModel({
    wanted: null,
    statuses: only('claude', 'not-connected', false),
    models,
  })

  expect(pick.selected).toEqual(gpt5())
  expect(pick.notice).toBeNull()
  expect(pick.heldBecause).toBeNull()
})

it('starts on the Model the Provider’s default resolves to, named as the default', () => {
  const pick = pickModel({
    wanted: null,
    statuses: connected,
    models,
  })

  expect(pick.selected).toEqual(opus())
  expect(pick.heldBecause).toBeNull()
})

it('passes over a signed-out Provider when nothing is wanted', () => {
  const pick = pickModel({
    wanted: null,
    statuses: only('claude', 'signed-out'),
    models,
  })

  expect(pick.selected).toEqual(gpt5())
})

it('keeps the wanted Model while its Provider lists it', () => {
  const pick = pickModel({
    wanted: recorded('claude', 'haiku'),
    statuses: connected,
    models,
  })

  expect(pick.selected).toEqual({
    provider: 'claude',
    model: 'haiku',
    name: 'HAIKU',
    entry: 'haiku',
  })
  expect(pick.notice).toBeNull()
  expect(pick.heldBecause).toBeNull()
})

it('keeps a Reply’s Model by the id it recorded, named by the entry that resolves to it', () => {
  const pick = pickModel({
    wanted: recorded('claude', 'opus-4-7'),
    statuses: connected,
    models,
  })

  expect(pick.selected).toEqual(opus())
  expect(pick.notice).toBeNull()
})

const opus47 = model('opus-4-7', {name: 'Opus 4.7'})

it('shows the picked entry while it still resolves to the Model picked on it', () => {
  const pick = pickModel({
    wanted: {provider: 'claude', model: 'opus-4-7', entry: 'default'},
    statuses: connected,
    models: {
      ...models,
      claude: [
        model('default', {
          name: 'Default',
          isDefault: true,
          resolvesTo: 'opus-4-7',
        }),
        model('opus', {resolvesTo: 'opus-4-7'}),
        opus47,
      ],
    },
  })

  expect(pick.selected).toEqual({
    provider: 'claude',
    model: 'opus-4-7',
    name: 'Default',
    entry: 'default',
  })
})

it('stays on the Model an alias resolved to when picked, after the alias moves', () => {
  const pick = pickModel({
    wanted: {provider: 'claude', model: 'opus-4-7', entry: 'opus'},
    statuses: connected,
    models: {
      ...models,
      claude: [model('opus', {resolvesTo: 'opus-5'}), opus47],
    },
  })

  expect(pick.selected).toEqual({
    provider: 'claude',
    model: 'opus-4-7',
    name: 'Opus 4.7',
    entry: 'opus-4-7',
  })
})

it('resolves a recorded alias to the Model it names, never sending the alias', () => {
  const pick = pickModel({
    wanted: recorded('claude', 'default'),
    statuses: connected,
    models: {
      ...models,
      claude: [model('default', {isDefault: true, resolvesTo: 'opus-4-7'})],
    },
  })

  expect(pick.selected?.model).toBe('opus-4-7')
})

it('holds Send, saying so, when the wanted Model needs an app update', () => {
  const pick = pickModel({
    wanted: recorded('claude', 'haiku'),
    statuses: connected,
    models: {
      ...models,
      claude: [
        model('haiku', {needsAppUpdate: true}),
        model('opus', {isDefault: true}),
      ],
    },
  })

  expect(pick.selected).toBeNull()
  expect(pick.notice).toBe('HAIKU needs an app update')
  expect(pick.heldBecause).toBe('Pick a Model to send')
})

it('holds Send, saying which Model is gone, when the wanted Model is no longer offered', () => {
  const pick = pickModel({
    wanted: recorded('claude', 'sonnet-3'),
    statuses: connected,
    models,
  })

  expect(pick.selected).toBeNull()
  expect(pick.notice).toBe('sonnet-3 is no longer offered')
  expect(pick.heldBecause).toBe('Pick a Model to send')
})

it('takes the first usable Model as the default when the marked one needs an app update', () => {
  const pick = pickModel({
    wanted: null,
    statuses: connected,
    models: {
      ...models,
      claude: [
        model('opus', {isDefault: true, needsAppUpdate: true}),
        model('haiku'),
      ],
    },
  })

  expect(pick.selected).toMatchObject({model: 'haiku', entry: 'haiku'})
})

it('offers every connected Provider’s Models at the root, a gated one included', () => {
  const gated = model('gpt-6', {needsAppUpdate: true})

  const pick = pickModel({
    wanted: null,
    statuses: connected,
    models: {...models, chatgpt: [...chatgptModels, gated]},
  })

  expect(pick.groups).toEqual([
    {provider: 'claude', models: claudeModels},
    {provider: 'chatgpt', models: [...chatgptModels, gated]},
  ])
})

it('offers no Models of a Provider that isn’t connected', () => {
  const pick = pickModel({
    wanted: null,
    statuses: only('chatgpt', 'not-connected', false),
    models,
  })

  expect(pick.groups.map(group => group.provider)).toEqual(['claude'])
})

it('keeps a signed-out Provider’s Model, offering to sign in again and holding Send', () => {
  const pick = pickModel({
    wanted: recorded('claude', 'haiku'),
    statuses: only('claude', 'signed-out'),
    models,
  })

  expect(pick.selected).toEqual({
    provider: 'claude',
    model: 'haiku',
    name: 'HAIKU',
    entry: 'haiku',
  })
  expect(pick.notice).toBeNull()
  expect(pick.signInAgain).toBe('claude')
  expect(pick.heldBecause).toBe('Sign in to Claude again to send')
})

it('keeps the picked default named as the default while its Provider is signed out', () => {
  const pick = pickModel({
    wanted: {provider: 'claude', model: 'opus-4-7', entry: 'default'},
    statuses: only('claude', 'signed-out'),
    models: {
      ...models,
      claude: [
        model('default', {
          name: 'Default',
          isDefault: true,
          resolvesTo: 'opus-4-7',
        }),
        model('opus', {resolvesTo: 'opus-4-7'}),
      ],
    },
  })

  expect(pick.selected).toEqual({
    provider: 'claude',
    model: 'opus-4-7',
    name: 'Default',
    entry: 'default',
  })
})

it('keeps a signed-out Provider’s Model by its id when the list doesn’t know it', () => {
  const pick = pickModel({
    wanted: recorded('claude', 'opus-4-7'),
    statuses: only('claude', 'signed-out'),
    models: {...models, claude: []},
  })

  expect(pick.selected).toEqual({
    provider: 'claude',
    model: 'opus-4-7',
    name: 'opus-4-7',
    entry: null,
  })
})

it('goes on, in a Thread or a new Tree, on another connected Provider, saying so, when the wanted one was removed', () => {
  const pick = pickModel({
    wanted: recorded('claude', 'opus-4-7'),
    statuses: only('claude', 'not-connected', false),
    models,
  })

  expect(pick.selected).toEqual(gpt5())
  expect(pick.notice).toBe('Claude isn’t connected · using GPT-5')
  expect(pick.heldBecause).toBeNull()
})

it('holds Send at the root, saying why, when no Provider is connected', () => {
  const pick = pickModel({
    wanted: recorded('claude', 'opus-4-7'),
    statuses: [
      {
        provider: 'claude',
        status: 'not-connected',
        account: null,
        capabilities: null,
        sandbox: null,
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
    ],
    models,
  })

  expect(pick.selected).toBeNull()
  expect(pick.notice).toBe('Claude isn’t connected')
  expect(pick.heldBecause).toBe('Connect a Provider to send')
})

it('holds Send while the wanted Model’s Provider hasn’t listed any Models', () => {
  const pick = pickModel({
    wanted: recorded('claude', 'opus-4-7'),
    statuses: connected,
    models: {...models, claude: []},
  })

  expect(pick.selected).toBeNull()
  expect(pick.heldBecause).toBe('Loading Models…')
})

it('holds Send while the first connected Provider hasn’t listed any Models', () => {
  const pick = pickModel({
    wanted: null,
    statuses: connected,
    models: {...models, claude: []},
  })

  expect(pick.selected).toBeNull()
  expect(pick.heldBecause).toBe('Loading Models…')
})

it('holds Send, saying so, when every Model of the Provider needs an app update', () => {
  const pick = pickModel({
    wanted: null,
    statuses: only('chatgpt', 'not-connected', false),
    models: {...models, claude: [model('opus', {needsAppUpdate: true})]},
  })

  expect(pick.selected).toBeNull()
  expect(pick.heldBecause).toBe(
    'Claude offers no Model this app version can use'
  )
})

it('wants the exact Model the attached Reply recorded over the last-used one', () => {
  expect(
    wantedOf(
      null,
      {provider: 'claude', model: 'opus-4-7'},
      {provider: 'chatgpt', model: 'gpt-5'}
    )
  ).toEqual({provider: 'claude', model: 'opus-4-7', entry: null})
})

it('wants the last-used Model for a new Tree', () => {
  expect(wantedOf(null, null, {provider: 'chatgpt', model: 'gpt-5'})).toEqual({
    provider: 'chatgpt',
    model: 'gpt-5',
    entry: null,
  })
})

it.each([
  ['restarting', 'Claude is starting…'],
  ['starting', 'Claude is starting…'],
  ['failed', 'Claude isn’t running'],
] satisfies [ProviderStatus['status'], string][])(
  'keeps the wanted Model while its Provider’s host is %s, holding Send until it is ready',
  (status, reason) => {
    const pick = pickModel({
      wanted: recorded('claude', 'haiku'),
      statuses: only('claude', status),
      models,
    })

    expect(pick.selected).toEqual({
      provider: 'claude',
      model: 'haiku',
      name: 'HAIKU',
      entry: 'haiku',
    })
    expect(pick.notice).toBeNull()
    expect(pick.heldBecause).toBe(reason)
  }
)

it('holds Send while the first connected Provider’s host restarts, when nothing is wanted', () => {
  const pick = pickModel({
    wanted: null,
    statuses: only('claude', 'restarting'),
    models,
  })

  expect(pick.selected).toMatchObject({provider: 'claude', model: 'opus-4-7'})
  expect(pick.heldBecause).toBe('Claude is starting…')
})

const NOW = Date.parse('2026-12-15T12:00:00.000Z')
const inOneHour = new Date(NOW + 60 * 60_000).toISOString()

function fullUsage(fields: Partial<UsageWindow>): Usage {
  return {
    windows: [
      {
        id: 'window',
        minutes: 300,
        model: null,
        usedPercent: 100,
        resetsAt: inOneHour,
        ...fields,
      },
    ],
    onCredits: false,
    readable: true,
    updatedAt: new Date(NOW).toISOString(),
  }
}

const NO_USAGE = {claude: null, chatgpt: null}

it('offers, for a limited Provider, the other Provider’s default by the concrete Model it runs', () => {
  const offer = offerFor(
    'chatgpt',
    {
      statuses: connected,
      models: {
        ...models,
        claude: [
          model('default', {
            name: 'Default (recommended)',
            isDefault: true,
            resolvesTo: 'opus-5-5',
          }),
          model('opus', {name: 'Opus 5.5', resolvesTo: 'opus-5-5'}),
        ],
      },
      usage: NO_USAGE,
    },
    NOW
  )

  expect(offer).toEqual({
    provider: 'claude',
    model: 'opus-5-5',
    entry: 'opus',
    name: 'Opus 5.5',
  })
})

it.each([
  ['isn’t connected', only('claude', 'not-connected', false), models],
  ['is signed out', only('claude', 'signed-out'), models],
  ['lists no Models yet', connected, {...models, claude: []}],
  [
    'offers no Model this app version can use',
    connected,
    {...models, claude: [model('opus', {needsAppUpdate: true})]},
  ],
] satisfies [string, ProviderStatus[], typeof models][])(
  'offers no Model when the other Provider %s',
  (_, statuses, listed) => {
    expect(
      offerFor('chatgpt', {statuses, models: listed, usage: NO_USAGE}, NOW)
    ).toBeNull()
  }
)

function offeredFor(chatgpt: Usage) {
  return offerFor(
    'claude',
    {statuses: connected, models, usage: {claude: null, chatgpt}},
    NOW
  )
}

it('passes over a Model on the other Provider whose own limit holds, and offers none once that Provider’s limit holds', () => {
  expect(
    offeredFor(fullUsage({minutes: 10_080, model: 'GPT-5'}))
  ).toMatchObject({
    model: 'gpt-5-mini',
  })
  expect(offeredFor(fullUsage({}))).toBeNull()
})
