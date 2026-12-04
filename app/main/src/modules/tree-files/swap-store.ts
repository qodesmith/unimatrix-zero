import type {Git} from './git'
import type {VersionedFolder} from './store'

import fs from 'node:fs'
import path from 'node:path'

import {placeLargeFiles} from './large-files'
import {EMPTY_TREE, commitFolder} from './store'

function swapRef(id: string) {
  return `refs/uz/swaps/${id}`
}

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
    ref: swapRef(id),
    message: `Swap ${id}`,
    parent,
  })
}

export async function dropSwapSnapshot(git: Git, store: string, id: string) {
  await git({store}, ['update-ref', '-d', swapRef(id)])
}

/**
 * Replaces the files the folder's index holds with the Snapshot's, or with
 * none. What the index doesn't hold stays, unless the Snapshot holds a file
 * at its path: that one is overwritten, and no copy is kept.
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

  if (commit)
    await placeLargeFiles(git, {store, folder: checkout.folder}, commit)
}

const NAMED = 5

function overwriting(paths: string[]) {
  const named = paths.slice(0, NAMED).join(', ')
  const more = paths.length - NAMED
  const one = paths.length === 1

  return `The folder has its own ${named}${more > 0 ? ` and ${String(more)} more` : ''}, which the app doesn’t save, and this Thread has ${one ? 'a file' : 'files'} there too. Move ${one ? 'it' : 'them'} out of the folder, then try again.`
}

/**
 * A file already at a path the switch from `left` adds is one the app doesn't
 * save, such as `.env`, and the switch would overwrite it with no copy kept.
 */
export async function refuseOverwrites(
  git: Git,
  {store, folder}: VersionedFolder,
  {left, entering}: {left: string; entering: string | null}
) {
  if (entering === null) return

  const added = await git({store}, [
    'diff-tree',
    '-r',
    '--name-only',
    '-z',
    '--diff-filter=A',
    left,
    entering,
  ])

  const overwritten = added.split('\0').filter(
    entry =>
      entry !== '' &&
      fs.lstatSync(path.join(folder, ...entry.split('/')), {
        throwIfNoEntry: false,
      }) !== undefined
  )

  if (overwritten.length > 0) throw new Error(overwriting(overwritten))
}
