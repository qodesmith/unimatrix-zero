import type {Git} from './git'

import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'

import {storeOfTree, storesFolderOf} from './folder'
import {isStoredLargeFile, largeFileIn, largeFilesOf} from './large-files'
import {cloneOrCopy} from './location'
import {removeAll, removeTreeFolders} from './removal'
import {makeStore} from './store'

/**
 * Names no repository, so git reads no config from beside the bundle (ADR
 * 0014).
 */
const NO_STORE = '/dev/null'

const OWN_REF = /^refs\/uz\/[\w./-]+$/u

type Queue = <T>(treeId: string, work: () => Promise<T>) => Promise<T>

interface RestoreDeps {
  userData: string
  git: Git
  queue: Queue
  forget: (treeId: string) => void
  staging: Set<string>
}

export interface StoreSource {
  bundle: string | null
  refs: string[]
  /** Each named by its SHA-256, which the caller has checked. */
  largeFiles: string[]
}

export interface StagedStore {
  /** Fetched beside the Tree's store; null when the Tree keeps none. */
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
      await fs.promises.rm(file, {force: true})
    })
    await fs.promises.chmod(part, 0o444)
    await fs.promises.rename(part, kept)
  } finally {
    await fs.promises.rm(part, {force: true})
  }
}

export function createStoreRestore({
  userData,
  git,
  queue,
  forget,
  staging,
}: RestoreDeps) {
  function freshOf(treeId: string) {
    return path.join(storesFolderOf(userData), `${treeId}.restoring`)
  }

  return {
    /** Every ref a complete bundle names; rejects any other bundle. */
    bundleHeads: async (bundle: string) => bundleHeads(git, bundle),

    /**
     * Makes the store `from` holds beside the Tree's, changing nothing the
     * Tree has, so a bundle git refuses rejects before the caller writes.
     */
    async stageStore(treeId: string, from: StoreSource): Promise<StagedStore> {
      refuseUnknown(from)

      const fresh = freshOf(treeId)
      staging.add(treeId)

      return queue(treeId, async () => {
        await removeAll(fresh)

        try {
          const made = await fetchInto(git, fresh, from)

          return {store: made ? fresh : null, largeFiles: from.largeFiles}
        } catch (error) {
          await removeAll(fresh)
          staging.delete(treeId)
          throw error
        }
      })
    },

    /** A staged store the Restore didn't use. */
    async dropStagedStore(treeId: string) {
      const fresh = freshOf(treeId)

      await queue(treeId, async () => {
        await removeAll(fresh)
        staging.delete(treeId)
      })
    },

    /**
     * Replaces the Tree's store, large files and Working copy folders with
     * what `staged` holds: a Tree with no staged store ends with no store.
     */
    async restoreStore(treeId: string, staged: StagedStore) {
      const store = storeOfTree(userData, treeId)

      await queue(treeId, async () => {
        try {
          forget(treeId)
          await removeTreeFolders(userData, treeId)

          if (staged.store !== null)
            await fs.promises.rename(staged.store, store)
        } finally {
          await removeAll(freshOf(treeId))
          staging.delete(treeId)
        }

        if (staged.largeFiles.length === 0) return

        fs.mkdirSync(largeFilesOf(store), {recursive: true, mode: 0o700})

        for (const file of staged.largeFiles) await moveLargeFile(store, file)
      })
    },
  }
}
