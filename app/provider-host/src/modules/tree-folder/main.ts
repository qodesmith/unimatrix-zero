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

export function isInWorkingCopy(workingCopy: string, file: string) {
  const absolute = path.resolve(workingCopy, file)

  return (
    isAtOrUnder(workingCopy, absolute) &&
    realPath(absolute) !== realPath(workingCopy)
  )
}

/** One Tree's folder, `own`, under `all`, which holds every Tree's. */
interface TreeSplit {
  own: string
  all: string
}

export function isInAnotherTree({own, all}: TreeSplit, file: string) {
  const absolute = path.resolve(own, file)

  return isAtOrUnder(all, absolute) && !isAtOrUnder(own, absolute)
}

export function isHidden(
  {workingCopy, hiddenFolders}: {workingCopy: string; hiddenFolders: string[]},
  file: string
) {
  const absolute = path.resolve(workingCopy, file)

  return hiddenFolders.some(folder => isAtOrUnder(folder, absolute))
}

/** Where a Reply's Working copy is, and where its Tree's others can be. */
export type BranchFolders = Pick<
  ReplyRequest,
  | 'treeId'
  | 'workingCopy'
  | 'treesFolder'
  | 'workingCopiesFolder'
  | 'linkedFolder'
>

function isLinked({workingCopy, linkedFolder}: BranchFolders) {
  return (
    linkedFolder !== undefined &&
    realPath(linkedFolder) === realPath(workingCopy)
  )
}

/**
 * Where the Tree's first Working copy is. Any other Working copy in neither
 * folder claims none of the Trees' folder, so every Tree's first is hidden
 * from it.
 */
function firstOf(folders: BranchFolders) {
  const {treeId, workingCopy, treesFolder, workingCopiesFolder} = folders
  const [inTrees] = namesBelow(treesFolder, workingCopy) ?? []

  if (inTrees !== undefined) return path.join(treesFolder, inTrees)

  return isLinked(folders) ||
    isAtOrUnder(path.join(workingCopiesFolder, treeId), workingCopy)
    ? path.join(treesFolder, treeId)
    : workingCopy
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
    {own: firstOf(folders), all: treesFolder},
    {own: path.join(workingCopiesFolder, treeId), all: workingCopiesFolder},
  ]
}

/**
 * Readable, so the AI can combine Branches, but never this Reply's to edit.
 * The Linked folder is another Branch's to every Reply that isn't in it.
 */
export function isInAnotherBranch(folders: BranchFolders, file: string) {
  const absolute = path.resolve(folders.workingCopy, file)
  const {linkedFolder} = folders

  const branches = [
    ...workingCopySplits(folders).map(split => split.own),
    ...(linkedFolder === undefined ? [] : [linkedFolder]),
  ]

  return (
    branches.some(folder => isAtOrUnder(folder, absolute)) &&
    !isAtOrUnder(folders.workingCopy, absolute)
  )
}

function isInAnotherTreesCopy(folders: BranchFolders, file: string) {
  const absolute = path.resolve(folders.workingCopy, file)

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
  const absolute = path.resolve(folders.workingCopy, file)

  return (
    isInAnotherTreesCopy(folders, absolute) ||
    isInAnotherBranch(folders, absolute) ||
    isHidden(folders, absolute) ||
    isAtOrUnder(folders.attachmentFolders.all, absolute)
  )
}

export function holdsEveryTree({own, all}: TreeSplit, folder: string) {
  return isAtOrUnder(path.resolve(own, folder), all)
}

export function holdsHiddenFolder(
  {workingCopy, hiddenFolders}: {workingCopy: string; hiddenFolders: string[]},
  folder: string
) {
  const searched = path.resolve(workingCopy, folder)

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
export function otherTreeFolders({own, all}: TreeSplit) {
  const names = namesBelow(all, own)

  if (names === null) return [all]

  return namesIn(all)
    .filter(name => name !== names[0])
    .toSorted()
    .map(name => path.join(all, name))
}
