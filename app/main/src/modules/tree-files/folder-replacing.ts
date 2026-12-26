import {randomUUID} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import {errorOf} from './failures'
import {namesIn, storeOfTree, storesFolderOf, treeFoldersOf} from './folder'
import {largeFilesOf} from './large-files'
import {onceUnlockedSync} from './locked'

const ASIDE =
  /^(?<treeId>[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})\.replaced-[\da-f-]+$/u

const FILES_ASIDE =
  'Some of this Tree’s files are out of place, because another program was using them. Close any program that may have them open, then try again.'

export const REPLACED_MARKER = 'replaced'

export class FilesLeftAside extends Error {}

interface Move {
  from: string
  to: string
}

function movesInto(aside: string, userData: string, treeId: string): Move[] {
  return Object.entries(treeFoldersOf(userData, treeId)).map(
    ([name, from]) => ({
      from,
      to: path.join(aside, name),
    })
  )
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

/** Keep synchronous: no Reply may start between the moves and `writeRows`. */
export function replaceFolders(
  userData: string,
  {treeId, fresh}: {treeId: string; fresh: string},
  writeRows: () => void
) {
  const store = storeOfTree(userData, treeId)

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

  try {
    fs.writeFileSync(path.join(aside, REPLACED_MARKER), '')
  } catch {
    // Without it, the old files go back under the new rows if the folder is
    // still here at the next launch, Prompt or Restore.
  }
}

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

export function filesPutBackIn(userData: string) {
  return (treeId: string) => {
    try {
      putBackAside(userData, treeId)
    } catch (error) {
      throw new FilesLeftAside(FILES_ASIDE, {cause: error})
    }
  }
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
