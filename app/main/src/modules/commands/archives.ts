import type {Handlers} from './handlers'

import {found} from './not-found'

type ArchiveCommand = `archive.${string}`

export const archiveHandlers = {
  'archive.contents': async ({target}, {archives}) =>
    found(await archives.contents(target)),

  'archive.save': async ({target}, {archives}) =>
    found(await archives.save(target)),
} satisfies Pick<Handlers, Extract<keyof Handlers, ArchiveCommand>>
