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
const REPLACED_MARKER = 'replaced'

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

/** All the moves back share one wait, since it blocks the process. */
function undo(done: Move[], cause: Error) {
  try {
    onceUnlockedSync(() => {
      for (let last = done.at(-1); last; last = done.at(-1)) {
        fs.renameSync(last.to, last.from)
        done.pop()
      }
    })
  } catch {
    throw new FilesLeftAside(cause.message, {cause})
  }
}

/**
 * Synchronous, so no Reply can start between the moves and `writeRows`. When
 * either fails, the Tree has the files it had. The caller removes the replaced
 * ones, which `asideFoldersOf` lists.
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
    fs.writeFileSync(path.join(aside, REPLACED_MARKER), '')
  })
}

/**
 * Puts back what a quit or a locked file left aside. Whatever is in its place
 * came from the Archive, as no Reply starts in the Tree until this succeeds.
 * Returns the folders to remove.
 */
export function putBackAside(userData: string, treeId: string): string[] {
  const folders = asideFoldersOf(userData, treeId)

  for (const aside of folders) {
    if (fs.existsSync(path.join(aside, REPLACED_MARKER))) continue

    try {
      onceUnlockedSync(() => {
        for (const {from, to} of movesInto(aside, userData, treeId)) {
          if (!fs.existsSync(to)) continue

          if (fs.existsSync(from)) {
            fs.renameSync(from, `${to}.archived-${randomUUID()}`)
          }

          fs.mkdirSync(path.dirname(from), {recursive: true})
          fs.renameSync(to, from)
        }
      })
    } catch (error) {
      const cause = errorOf(error)

      throw new FilesLeftAside(cause.message, {cause})
    }
  }

  return folders
}

export function treesWithFilesAside(userData: string) {
  return new Set(
    namesIn(storesFolderOf(userData)).flatMap(
      name => ASIDE.exec(name)?.groups?.treeId ?? []
    )
  )
}

export function asideFoldersOf(userData: string, treeId: string) {
  const stores = storesFolderOf(userData)

  return namesIn(stores)
    .filter(name => ASIDE.exec(name)?.groups?.treeId === treeId)
    .map(name => path.join(stores, name))
}
