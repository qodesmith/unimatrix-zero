import type {TurnsDeps} from '#modules/turns/main'

import {dataFolderOf} from '#modules/database/main'
import {
  storesFolderOf,
  treesFolderOf,
  workingCopiesFolderOf,
} from '#modules/tree-files/main'
import {providersFolderOf} from '#modules/vendor-programs/main'

export function sandboxFoldersOf(
  userData: string
): TurnsDeps['sandboxFolders'] {
  return {
    hiddenFolders: [
      providersFolderOf(userData),
      storesFolderOf(userData),
      dataFolderOf(userData),
    ],
    treesFolder: treesFolderOf(userData),
    workingCopiesFolder: workingCopiesFolderOf(userData),
  }
}
