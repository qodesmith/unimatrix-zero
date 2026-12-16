import type {Handlers} from './handlers'

type ConnectionCommand =
  | `provider.${string}`
  | `sign-in.${string}`
  | `usage.${string}`

export const connectionHandlers = {
  'provider.connect': ({provider}, {connections}) => {
    connections.connect(provider)

    return {}
  },

  'sign-in.open-page': ({provider}, {connections}) => {
    connections.openPage(provider)

    return {}
  },

  'sign-in.code': ({provider, code}, {connections}) => {
    connections.submitCode(provider, code)

    return {}
  },

  'sign-in.cancel': ({provider}, {connections}) => {
    connections.cancel(provider)

    return {}
  },

  'provider.running-replies': ({provider}, {connections}) => ({
    count: connections.runningReplies(provider),
  }),

  'provider.sign-out': async ({provider}, {connections}) => {
    await connections.signOut(provider)

    return {}
  },

  'provider.remove': async ({provider}, {connections}) => {
    await connections.remove(provider)

    return {}
  },

  'provider.download-again': ({provider}, {connections}) => {
    connections.downloadAgain(provider)

    return {}
  },

  'usage.refresh': async ({provider}, {connections}) => {
    await connections.refreshUsage(provider)

    return {}
  },
} satisfies Pick<Handlers, Extract<keyof Handlers, ConnectionCommand>>
