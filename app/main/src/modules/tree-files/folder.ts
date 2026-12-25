import fs from 'node:fs'
import path from 'node:path'

import {largeFilesOf} from './large-files'

export function treesFolderOf(userData: string) {
  return path.join(userData, 'trees')
}

export function workingCopiesFolderOf(userData: string) {
  return path.join(userData, 'working-copies')
}

export function storesFolderOf(userData: string) {
  return path.join(userData, 'tree-stores')
}

export function storeOfTree(userData: string, treeId: string) {
  return path.join(storesFolderOf(userData), `${treeId}.git`)
}

function indexesOf(store: string) {
  return path.join(store, 'uz-indexes')
}

export function indexIn(store: string, workingCopyId: string) {
  return path.join(indexesOf(store), workingCopyId)
}

export function namesIn(folder: string) {
  return fs.existsSync(folder) ? fs.readdirSync(folder) : []
}

/** Skips `<id>.lock` and the like: a Snapshot the app quit in leaves them. */
export function indexedWorkingCopies(store: string) {
  return namesIn(indexesOf(store)).filter(name => !name.includes('.'))
}

export function folderOf(userData: string, {folder}: {folder: string}) {
  return path.isAbsolute(folder)
    ? folder
    : path.join(userData, ...folder.split('/'))
}

export function branchFoldersOf(userData: string, treeId: string) {
  return {
    first: path.join(treesFolderOf(userData), treeId),
    others: path.join(workingCopiesFolderOf(userData), treeId),
  }
}

/**
 * Every folder that holds a Tree's files, a Linked folder apart. The keys name
 * the folders inside one a Restore set aside, so they never change.
 */
export function treeFoldersOf(userData: string, treeId: string) {
  const {first, others} = branchFoldersOf(userData, treeId)
  const store = storeOfTree(userData, treeId)

  return {first, others, store, 'large-files': largeFilesOf(store)}
}

export function newFolderName(
  userData: string,
  treeId: string,
  name: () => string
) {
  for (;;) {
    const folder = `working-copies/${treeId}/${name()}`

    if (!fs.existsSync(folderOf(userData, {folder}))) return folder
  }
}

/**
 * Moved aside at once, so a new Working copy can take its place while it is
 * still being removed.
 */
export async function removeWorkingCopy(userData: string, folder: string) {
  const from = folderOf(userData, {folder})

  if (!fs.existsSync(from)) return

  const aside = path.join(
    workingCopiesFolderOf(userData),
    '.removing',
    `${path.basename(from)}-${Date.now()}`
  )

  fs.mkdirSync(path.dirname(aside), {recursive: true})
  fs.renameSync(from, aside)
  await fs.promises.rm(aside, {recursive: true, force: true})
}

export function isEmpty(folder: string) {
  return !fs.existsSync(folder) || fs.readdirSync(folder).length === 0
}
