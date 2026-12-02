import type {Git} from './git'
import type {VersionedFolder} from './store'

import {EMPTY_TREE, commitFolder} from './store'

/**
 * A Working copy as its Thread leaves it, or enters the Linked folder.
 * Returns `parent` when nothing differs.
 */
export async function takeSwapSnapshot(
  git: Git,
  versioned: VersionedFolder,
  {id, parent}: {id: string; parent: string | null}
) {
  return commitFolder(git, versioned, {
    ref: `refs/uz/swaps/${id}`,
    message: `Swap ${id}`,
    parent,
  })
}

/**
 * Replaces the files the folder's index holds with the Snapshot's, or with
 * none. What the index doesn't hold, ignored files included, stays.
 */
export async function switchTo(
  git: Git,
  {store, ...checkout}: VersionedFolder,
  commit: string | null
) {
  await git({store, checkout}, [
    'read-tree',
    '--reset',
    '-u',
    commit ?? EMPTY_TREE,
  ])
}
