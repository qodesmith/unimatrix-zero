import type {Database} from '#modules/database/main'
import type {WorkingCopyNotes} from './section'
import type {WorkingCopyRow} from './working-copies'

import {branchFoldersOf, folderOf} from './folder'
import {instructionsIn} from './instructions'
import {linkedFolderOf} from './working-copies'

/** What the files section says of a Working copy, read as its Reply starts. */
export function notesOf(
  db: Database,
  userData: string,
  row: WorkingCopyRow
): WorkingCopyNotes {
  const folder = folderOf(userData, row)
  const linkedFolder = linkedFolderOf(db, row.treeId)

  return {
    folder,
    branches: branchFoldersOf(userData, row.treeId),
    linkedFolder,
    instructions: linkedFolder === null ? [] : instructionsIn(folder),
    missing: row.missingFiles,
    missingUnknown: row.missingUnknown,
    olderSnapshot: row.olderSnapshot,
    setupFailure: row.setupFailure,
  }
}
