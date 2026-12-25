import type {Handlers} from './handlers'

import {found, NotFoundError} from './not-found'

type StorageCommand = `storage.${string}`

export const storageHandlers = {
  'storage.figure': async ({target}, {storage}) => {
    const bytes = await storage.figure(target)

    if (bytes === null) {
      throw new NotFoundError(
        target.kind === 'trees'
          ? 'That Tree no longer exists.'
          : 'That Prompt no longer exists.'
      )
    }

    return {bytes}
  },

  'storage.overview': async (_command, {storage}) => storage.overview(),

  'storage.reveal': ({treeId}, {trees, storage}) => {
    found(trees.get(treeId))
    storage.reveal(treeId)

    return {}
  },
} satisfies Pick<Handlers, Extract<keyof Handlers, StorageCommand>>
