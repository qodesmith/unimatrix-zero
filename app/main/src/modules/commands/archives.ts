import type {Diagnostics} from '#modules/diagnostics/main'
import type {Handlers} from './handlers'

import {OwnFilesUnreadable} from '#modules/archives/main'

import {found} from './not-found'

type ArchiveCommand = `archive.${string}`

/** The dialog asks the user to report it, so Diagnostics keeps it by its code. */
async function recordingUnreadable<T>(
  diagnostics: Pick<Diagnostics, 'recordError'>,
  run: () => Promise<T>
): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (error instanceof OwnFilesUnreadable) {
      diagnostics.recordError(error, 'own-files-unreadable')
    }

    throw error
  }
}

export const archiveHandlers = {
  'archive.contents': async ({target}, {archives, diagnostics}) =>
    found(
      await recordingUnreadable(diagnostics, async () =>
        archives.contents(target)
      )
    ),

  'archive.save': async ({target}, {archives, diagnostics}) =>
    found(
      await recordingUnreadable(diagnostics, async () => archives.save(target))
    ),

  'archive.pick': async (_command, {restore}) => restore.pick(),

  'archive.open': async ({fileId}, {restore}) => restore.open(fileId),

  'archive.restore': async ({type: _type, ...request}, {restore}) =>
    restore.restore(request),
} satisfies Pick<Handlers, Extract<keyof Handlers, ArchiveCommand>>
