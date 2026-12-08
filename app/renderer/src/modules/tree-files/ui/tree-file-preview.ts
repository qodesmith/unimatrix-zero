import type {TreeFile, TreeFileDetails} from '@uz/contract/tree-files'

import {formatSize} from '@uz/contract/sizes'

const CHANGES = {
  created: 'Created by this Reply',
  edited: 'Edited by this Reply',
  deleted: 'Deleted by this Reply',
}

export function headerLine(details: TreeFile) {
  return [
    details.path,
    formatSize(details.size),
    details.change && CHANGES[details.change],
  ]
    .filter(Boolean)
    .join(' · ')
}

/** Main refuses to open a file that isn't a document, or one deleted. */
export function opensInApp(details: TreeFileDetails) {
  return details.notOpened === null && details.change !== 'deleted'
}
