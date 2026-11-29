import fs from 'node:fs'
import path from 'node:path'

/**
 * Through the nearest folder that exists, so `/var` and `/private/var` agree.
 * Only `native` returns the letter case on disk: Node's own keeps the case
 * it was given.
 */
export function realPath(target: string): string {
  try {
    return fs.realpathSync.native(target)
  } catch {
    const parent = path.dirname(target)

    return parent === target
      ? target
      : path.join(realPath(parent), path.basename(target))
  }
}

export function namesBelow(folder: string, file: string) {
  const relative = path.relative(realPath(folder), realPath(file))
  const names = relative === '' ? [] : relative.split(path.sep)

  return names[0] === '..' || path.isAbsolute(relative) ? null : names
}

export function isAtOrUnder(folder: string, file: string) {
  return namesBelow(folder, file) !== null
}

export function isInTreeFolder(treeFolder: string, file: string) {
  const absolute = path.resolve(treeFolder, file)

  return (
    isAtOrUnder(treeFolder, absolute) &&
    realPath(absolute) !== realPath(treeFolder)
  )
}

export function isInAnotherTree(
  {treeFolder, treesFolder}: {treeFolder: string; treesFolder: string},
  file: string
) {
  const absolute = path.resolve(treeFolder, file)

  return (
    isAtOrUnder(treesFolder, absolute) && !isAtOrUnder(treeFolder, absolute)
  )
}

export function isHidden(
  {treeFolder, hiddenFolders}: {treeFolder: string; hiddenFolders: string[]},
  file: string
) {
  const absolute = path.resolve(treeFolder, file)

  return hiddenFolders.some(folder => isAtOrUnder(folder, absolute))
}

/**
 * Closed to edits. Every attachment is: its link shares its bytes with the
 * store and with each other Tree that holds it.
 */
export function isOffLimits(
  folders: {
    treeFolder: string
    treesFolder: string
    hiddenFolders: string[]
    attachmentFolders: {all: string}
  },
  file: string
) {
  const absolute = path.resolve(folders.treeFolder, file)

  return (
    isInAnotherTree(folders, absolute) ||
    isHidden(folders, absolute) ||
    isAtOrUnder(folders.attachmentFolders.all, absolute)
  )
}

export function holdsEveryTree(
  {treeFolder, treesFolder}: {treeFolder: string; treesFolder: string},
  folder: string
) {
  return isAtOrUnder(path.resolve(treeFolder, folder), treesFolder)
}

export function holdsHiddenFolder(
  {treeFolder, hiddenFolders}: {treeFolder: string; hiddenFolders: string[]},
  folder: string
) {
  const searched = path.resolve(treeFolder, folder)

  return hiddenFolders.some(hidden => isAtOrUnder(searched, hidden))
}

function namesIn(folder: string) {
  try {
    return fs.readdirSync(folder)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return []
    }

    throw error
  }
}

/**
 * A folder not made yet holds no other Tree's: attachments have none until the
 * first is sent.
 */
export function otherTreeFolders({
  treeFolder,
  treesFolder,
}: {
  treeFolder: string
  treesFolder: string
}) {
  const names = namesBelow(treesFolder, treeFolder)

  if (names === null) return [treesFolder]

  return namesIn(treesFolder)
    .filter(name => name !== names[0])
    .toSorted()
    .map(name => path.join(treesFolder, name))
}
