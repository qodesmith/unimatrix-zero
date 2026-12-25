import type {ArchivedTree} from './format'
import type {ArchiveReader} from './reader'

import {ARCHIVE_PATHS} from './format'

/** Counts each bundle twice: unzipped, and again as its store is fetched. */
export function bytesNeeded(
  reader: ArchiveReader,
  writing: ArchivedTree[],
  withSettings: boolean
) {
  const files = new Set(
    withSettings
      ? [
          ARCHIVE_PATHS.settings,
          ARCHIVE_PATHS.systemPromptLibrary,
          ARCHIVE_PATHS.themes,
        ]
      : []
  )

  const folders = writing.map(({id}) => `trees/${id}/`)

  for (const listed of reader.manifest.files) {
    if (folders.some(folder => listed.path.startsWith(folder))) {
      files.add(listed.path)
    }
  }

  for (const tree of writing) {
    for (const {sha256, shrunk} of tree.attachments) {
      if (sha256 !== null) files.add(ARCHIVE_PATHS.attachment(sha256))

      if (shrunk) {
        files.add(ARCHIVE_PATHS.shrunk(shrunk.sha256, shrunk.mediaType))
      }
    }

    for (const {provider, sessionId} of tree.sessions) {
      files.add(ARCHIVE_PATHS.session(provider, sessionId))
    }
  }

  return [...files, ...writing.map(({id}) => ARCHIVE_PATHS.bundle(id))].reduce(
    (sum, file) => sum + reader.sizeOf(file),
    0
  )
}
