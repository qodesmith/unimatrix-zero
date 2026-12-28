import type {Handlers} from './handlers'

type UpdatesCommand = `updates.${string}`

export const updateHandlers = {
  'updates.check': async (_command, {updates}) => updates.check(),

  'updates.download': (_command, {updates}) => {
    updates.download()

    return {}
  },

  'updates.dismiss-failure': (_command, {updates}) => {
    updates.dismissFailure()

    return {}
  },

  'updates.restart': async (_command, {updates}) => {
    await updates.restart()

    return {}
  },

  'updates.close-whats-new': (_command, {whatsNew}) => {
    whatsNew.close()

    return {}
  },
} satisfies Pick<Handlers, Extract<keyof Handlers, UpdatesCommand>>
