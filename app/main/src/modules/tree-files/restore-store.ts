import type {Git} from './git'

import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'

import {errorOf} from './failures'
import {namesIn, storeOfTree, storesFolderOf} from './folder'
import {
  asideFoldersOf,
  putBackAside,
  REPLACED_MARKER,
  replaceFolders,
  treesWithFilesAside,
} from './folder-replacing'
import {isStoredLargeFile, largeFileIn, largeFilesOf} from './large-files'
import {cloneOrCopy} from './location'
import {isLocked, onceUnlocked} from './locked'
import {removeAll} from './removal'
import {makeStore, storeExists} from './store'

/**
 * Names no repository, so git reads no config from beside the bundle (ADR
 * 0014).
 */
const NO_STORE = '/dev/null'

const OWN_REF = /^refs\/uz\/[\w./-]+$/u

const FRESH = /\.restoring(?:\.large-files)?$/u

type Queue = <T>(treeId: string, work: () => Promise<T>) => Promise<T>

interface RestoreDeps {
  userData: string
  git: Git
  queue: Queue
  forget: (treeId: string) => void
  staging: Set<string>
  report: (error: Error) => void
}

export interface StoreSource {
  bundle: string | null
  refs: string[]
  /** Each named by its SHA-256, which the caller has checked. */
  largeFiles: string[]
}

export interface StagedStore {
  store: string | null
  largeFiles: string[]
}

async function headerOf(bundle: string) {
  const input = fs.createReadStream(bundle)
  const lines = readline.createInterface({input, crlfDelay: Infinity})
  const header: string[] = []

  try {
    for await (const line of lines) {
      if (line === '') break

      header.push(line)
    }
  } finally {
    lines.close()
    input.destroy()

    // Windows can't remove the bundle's folder while the file is still open.
    if (!input.closed) await once(input, 'close')
  }

  return header
}

/** Each line after the signature that starts with `-` names a prerequisite. */
async function bundleHeads(git: Git, bundle: string) {
  const file = path.resolve(bundle)
  const listed = await git({store: NO_STORE}, ['bundle', 'list-heads', file])

  if ((await headerOf(file)).some(line => line.startsWith('-'))) {
    throw new Error(`The bundle ${file} needs commits it doesn’t hold.`)
  }

  return listed
    .split('\n')
    .filter(Boolean)
    .map(line => {
      const at = line.indexOf(' ')

      return {ref: line.slice(at + 1), commit: line.slice(0, at)}
    })
}

function refuseUnknown({refs, largeFiles}: StoreSource) {
  for (const ref of refs) {
    if (!OWN_REF.test(ref)) {
      throw new Error(`Only the app’s own refs are restored, not ${ref}.`)
    }
  }

  for (const file of largeFiles) {
    if (!isStoredLargeFile(path.basename(file))) {
      throw new Error(`The large file ${file} isn’t named by its SHA-256.`)
    }
  }
}

/**
 * Only objects and the refs asked for land, each checked as it comes (ADR
 * 0014).
 */
async function fetchInto(git: Git, store: string, {bundle, refs}: StoreSource) {
  if (bundle === null || refs.length === 0) return false

  await makeStore(git, store)
  await git({store}, [
    '-c',
    'transfer.fsckObjects=true',
    'fetch',
    '--quiet',
    '--no-tags',
    '--no-write-fetch-head',
    '--no-recurse-submodules',
    path.resolve(bundle),
    ...refs.map(ref => `${ref}:${ref}`),
  ])

  return true
}

async function moveLargeFile(store: string, file: string) {
  const kept = largeFileIn(store, path.basename(file))

  if (fs.existsSync(kept)) return

  const part = path.join(largeFilesOf(store), `.${randomUUID()}.part`)

  try {
    await fs.promises.rename(file, part).catch(async () => {
      await cloneOrCopy(file, part)
      await onceUnlocked(async () => fs.promises.rm(file, {force: true}))
    })
    await fs.promises.chmod(part, 0o444)
    await onceUnlocked(async () => fs.promises.rename(part, kept))
  } finally {
    await fs.promises.rm(part, {force: true})
  }
}

/**
 * The marker goes last: a removal cut short without it would have the old
 * files, by then only part there, put back over the restored ones.
 */
async function removeAside(aside: string) {
  for (const name of namesIn(aside)) {
    if (name !== REPLACED_MARKER) await removeAll(path.join(aside, name))
  }

  await removeAll(aside)
}

export function createStoreRestore({
  userData,
  git,
  queue,
  forget,
  staging,
  report,
}: RestoreDeps) {
  function freshOf(treeId: string) {
    return path.join(storesFolderOf(userData), `${treeId}.restoring`)
  }

  /** What stays locked is removed at the next launch. */
  async function discard(folder: string, remove = removeAll) {
    try {
      await remove(folder)
    } catch (error) {
      if (!isLocked(error)) report(errorOf(error))
    }
  }

  async function discardFresh(treeId: string) {
    const fresh = freshOf(treeId)
    await discard(fresh)
    await discard(largeFilesOf(fresh))
    staging.delete(treeId)
  }

  return {
    /** Whether any of the Tree's archived files are missing here. */
    lacksFiles(
      treeId: string,
      archived: {store: boolean; largeFiles: string[]}
    ) {
      const store = storeOfTree(userData, treeId)

      return (
        (archived.store && !storeExists(store)) ||
        archived.largeFiles.some(
          hash => !fs.existsSync(largeFileIn(store, hash))
        )
      )
    },

    bundleHeads: async (bundle: string) => bundleHeads(git, bundle),

    async stageStore(treeId: string, from: StoreSource): Promise<StagedStore> {
      refuseUnknown(from)

      const fresh = freshOf(treeId)
      staging.add(treeId)

      return queue(treeId, async () => {
        try {
          for (const folder of [fresh, largeFilesOf(fresh)]) {
            await onceUnlocked(async () => removeAll(folder))
          }

          const made = await fetchInto(git, fresh, from)

          return {store: made ? fresh : null, largeFiles: from.largeFiles}
        } catch (error) {
          await discardFresh(treeId)
          throw error
        }
      })
    },

    async dropStagedStore(treeId: string) {
      await queue(treeId, async () => discardFresh(treeId))
    },

    /**
     * `writeRows` makes the Tree's rows match the staged files. It runs in the
     * same tick as the moves, after `check`, and again on each retry. When any
     * of them fails, the Tree keeps the files it had.
     */
    async restoreStore(
      treeId: string,
      staged: StagedStore,
      {check, writeRows}: {check: () => void; writeRows: () => void}
    ) {
      const fresh = freshOf(treeId)

      await queue(treeId, async () => {
        try {
          if (staged.largeFiles.length > 0) {
            fs.mkdirSync(largeFilesOf(fresh), {recursive: true, mode: 0o700})
          }

          for (const file of staged.largeFiles) await moveLargeFile(fresh, file)

          await onceUnlocked(() => {
            check()
            forget(treeId)
            putBackAside(userData, treeId)

            replaceFolders(userData, {treeId, fresh}, writeRows)
          })

          for (const folder of asideFoldersOf(userData, treeId)) {
            await discard(folder, removeAside)
          }
        } finally {
          await discardFresh(treeId)
        }
      })
    },

    /** Run at launch, before anything reads or writes a Tree's files. */
    clearUnfinishedRestores() {
      const stores = storesFolderOf(userData)

      const unfinished = namesIn(stores)
        .filter(name => FRESH.test(name))
        .map(name => path.join(stores, name))

      const aside = [...treesWithFilesAside(userData)].flatMap(treeId => {
        try {
          return putBackAside(userData, treeId)
        } catch (error) {
          report(errorOf(error))

          return []
        }
      })

      const left = [
        ...aside.map(folder => ({folder, remove: removeAside})),
        ...unfinished.map(folder => ({folder, remove: removeAll})),
      ]

      for (const {folder, remove} of left) {
        const [treeId = ''] = path.basename(folder).split('.')

        void queue(treeId, async () => discard(folder, remove))
      }
    },
  }
}
