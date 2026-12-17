import {OWN_FILES_UNREADABLE} from '@uz/contract/archives'

export class OwnFilesUnreadable extends Error {
  constructor(cause: unknown) {
    super(OWN_FILES_UNREADABLE, {cause})
  }
}
