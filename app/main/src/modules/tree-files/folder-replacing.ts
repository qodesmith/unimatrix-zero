import {randomUUID} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import {errorOf} from './failures'
import {branchFoldersOf, namesIn, storeOfTree, storesFolderOf} from './folder'
import {largeFilesOf} from './large-files'
import {onceUnlockedSync} from './locked'

const ASIDE =
  /^(?<treeId>[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})\.replaced-[\da-f-]+$/u

/** In a folder set aside: the Tree's rows name the new files, so it can go. */
const REPLACED = 'replaced'

/** The Tree's own files are on disk, but not where it looks for them. */
export class FilesLeftAside extends Error {}

interface Move {
  from: string
  to: string
}

function placesOf(userData: string, treeId: string) {
  const {first, others} = branchFoldersOf(userData, treeId)
  const store = storeOfTree(userData, treeId)

  return {first, others, store, 'large-files': largeFilesOf(store)}
}

function movesInto(aside: string, userData: string, treeId: string): Move[] {
  return Object.entries(placesOf(userData, treeId)).map(([name, from]) => ({
    from,
    to: path.join(aside, name),
  }))
}

function bestEffort(run: () => void) {
  try {
    run()
  } catch {
    // The next launch clears what is left.
  }
}

function undo(done: Move[], cause: Error) {
  try {
    for (const {from, to} of done.toReversed()) {
      onceUnlockedSync(() => {
        fs.renameSync(to, from)
      })
    }
  } catch {
    throw new FilesLeftAside(cause.message, {cause})
  }
}

/**
 * Synchronous, so no Reply can start between the moves and `writeRows`. When
 * either fails, the Tree has the files it had. Returns the folder that holds
 * the replaced files, for the caller to remove.
 */
export function replaceFolders(
  userData: string,
  {treeId, fresh}: {treeId: string; fresh: string},
  writeRows: () => void
) {
  const {store} = placesOf(userData, treeId)

  const aside = path.join(
    storesFolderOf(userData),
    `${treeId}.replaced-${randomUUID()}`
  )

  fs.mkdirSync(aside, {recursive: true, mode: 0o700})
  const done: Move[] = []

  try {
    for (const move of [
      ...movesInto(aside, userData, treeId),
      {from: largeFilesOf(fresh), to: largeFilesOf(store)},
      {from: fresh, to: store},
    ]) {
      if (!fs.existsSync(move.from)) continue

      fs.renameSync(move.from, move.to)
      done.push(move)
    }

    writeRows()
  } catch (error) {
    undo(done, errorOf(error))
    bestEffort(() => {
      fs.rmdirSync(aside)
    })
    throw error
  }

  bestEffort(() => {
    fs.writeFileSync(path.join(aside, REPLACED), '')
  })

  return aside
}

/**
 * Puts back what a quit or a locked file left aside, and never over files the
 * Tree has now. Returns the folders to remove.
 */
export function putBackAside(
  userData: string,
  report: (error: Error) => void
): string[] {
  const stores = storesFolderOf(userData)

  return namesIn(stores).flatMap(name => {
    const treeId = ASIDE.exec(name)?.groups?.treeId

    if (treeId === undefined) return []

    const aside = path.join(stores, name)

    if (fs.existsSync(path.join(aside, REPLACED))) return [aside]

    try {
      for (const {from, to} of movesInto(aside, userData, treeId)) {
        if (!fs.existsSync(to) || fs.existsSync(from)) continue

        fs.mkdirSync(path.dirname(from), {recursive: true})
        onceUnlockedSync(() => {
          fs.renameSync(to, from)
        })
      }
    } catch (error) {
      report(errorOf(error))
    }

    return namesIn(aside).length === 0 ? [aside] : []
  })
}

export function asideFoldersOf(userData: string, treeId: string) {
  const stores = storesFolderOf(userData)

  return namesIn(stores)
    .filter(name => ASIDE.exec(name)?.groups?.treeId === treeId)
    .map(name => path.join(stores, name))
}
