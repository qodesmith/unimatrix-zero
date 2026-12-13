import type {Git} from './git'

import fs from 'node:fs/promises'
import path from 'node:path'

import {largeFilesOf} from './large-files'
import {snapshotRefs} from './snapshot-refs'
import {storeExists} from './store'

const OWN_REFS = 'refs/uz/'

const HASH = /^[\da-f]{64}$/u

interface BundleDeps {
  git: Git
  queue: <T>(treeId: string, work: () => Promise<T>) => Promise<T>
  storeOf: (treeId: string) => string
}

async function sizeOf(file: string) {
  const stats = await fs.lstat(file).catch(() => null)

  return stats?.isFile() ? stats.size : null
}

/** Never follows a link. */
async function bytesIn(folder: string): Promise<number> {
  const entries = await fs
    .readdir(folder, {recursive: true, withFileTypes: true})
    .catch(() => [])

  const sizes = await Promise.all(
    entries
      .filter(entry => entry.isFile())
      .map(async entry => sizeOf(path.join(entry.parentPath, entry.name)))
  )

  return sizes.reduce<number>((sum, size) => sum + (size ?? 0), 0)
}

/** A file still being written there has a temporary name, not a hash. */
async function largeFilesIn(store: string) {
  const folder = largeFilesOf(store)
  const names = await fs.readdir(folder).catch(() => [])
  const found: {hash: string; file: string; size: number}[] = []

  for (const hash of names.filter(name => HASH.test(name))) {
    const file = path.join(folder, hash)
    const size = await sizeOf(file)

    if (size !== null) found.push({hash, file, size})
  }

  return found
}

export function createBundling({git, queue, storeOf}: BundleDeps) {
  return {
    /**
     * Writes the Tree's store to `file` as a git bundle of the app's own refs,
     * and lists its large files in the same queued step, so no Snapshot lands
     * between them. False when it has none to write.
     */
    async bundleStore(treeId: string, file: string) {
      const store = storeOf(treeId)

      if (!storeExists(store)) return false

      return queue(treeId, async () => {
        const refs = await snapshotRefs(git, store, [OWN_REFS])

        if (refs.length === 0) return false

        await git({store}, [
          'bundle',
          'create',
          '--quiet',
          file,
          `--glob=${OWN_REFS}*`,
        ])

        return {largeFiles: await largeFilesIn(store)}
      })
    },

    /** The store's objects, about as large as its bundle. */
    async storeSize(treeId: string) {
      return bytesIn(path.join(storeOf(treeId), 'objects'))
    },

    async largeFilesSize(treeId: string) {
      const found = await largeFilesIn(storeOf(treeId))

      return found.reduce((sum, {size}) => sum + size, 0)
    },
  }
}
