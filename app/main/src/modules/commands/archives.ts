import type {Handlers} from './handlers'

import {found} from './not-found'

type ArchiveCommand = `archive.${string}`

export const archiveHandlers = {
  'archive.contents': async ({target}, {archives}) =>
    found(await archives.contents(target)),

  'archive.save': async ({target}, {archives}) =>
    found(await archives.save(target)),

  'archive.pick': async (_command, {restore}) => restore.pick(),

  'archive.open': async ({fileId}, {restore}) => restore.open(fileId),

  'archive.restore': async ({type: _type, ...request}, {restore}) =>
    restore.restore(request),
} satisfies Pick<Handlers, Extract<keyof Handlers, ArchiveCommand>>
