import type {ReplyRequest} from '@uz/contract/host'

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

interface TreeSplit {
  treeFolder: string
  treesFolder: string
}

/** Where a Reply's Working copy is, and where its Tree's others can be. */
export type BranchFolders = Pick<
  ReplyRequest,
  'treeId' | 'treeFolder' | 'treesFolder' | 'workingCopiesFolder'
>

/**
 * Where the Tree's first Working copy is. A Working copy in neither folder
 * claims none of the Trees' folder, so every Tree's first is hidden from it.
 */
function firstOf({
  treeId,
  treeFolder,
  treesFolder,
  workingCopiesFolder,
}: BranchFolders) {
  const [inTrees] = namesBelow(treesFolder, treeFolder) ?? []

  if (inTrees !== undefined) return path.join(treesFolder, inTrees)

  return isAtOrUnder(path.join(workingCopiesFolder, treeId), treeFolder)
    ? path.join(treesFolder, treeId)
    : treeFolder
}

/**
 * A Tree's own folder under each folder that holds every Tree's: its first
 * Working copy, and the folder of its others.
 */
export function workingCopySplits(
  folders: BranchFolders
): [first: TreeSplit, others: TreeSplit] {
  const {treeId, treesFolder, workingCopiesFolder} = folders

  return [
    {treeFolder: firstOf(folders), treesFolder},
    {
      treeFolder: path.join(workingCopiesFolder, treeId),
      treesFolder: workingCopiesFolder,
    },
  ]
}

/** Readable, so the AI can combine Branches, but never this Reply's to edit. */
export function isInAnotherBranch(folders: BranchFolders, file: string) {
  const absolute = path.resolve(folders.treeFolder, file)

  return (
    workingCopySplits(folders).some(split =>
      isAtOrUnder(split.treeFolder, absolute)
    ) && !isAtOrUnder(folders.treeFolder, absolute)
  )
}

function isInAnotherTreesCopy(folders: BranchFolders, file: string) {
  const absolute = path.resolve(folders.treeFolder, file)

  return workingCopySplits(folders).some(split =>
    isInAnotherTree(split, absolute)
  )
}

/**
 * Closed to edits. Every attachment is: its link shares its bytes with the
 * store and with each other Tree that holds it.
 */
export function isOffLimits(
  folders: BranchFolders & {
    hiddenFolders: string[]
    attachmentFolders: {all: string}
  },
  file: string
) {
  const absolute = path.resolve(folders.treeFolder, file)

  return (
    isInAnotherTreesCopy(folders, absolute) ||
    isInAnotherBranch(folders, absolute) ||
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
