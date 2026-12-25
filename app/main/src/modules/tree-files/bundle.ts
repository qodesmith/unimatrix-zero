import type {Git} from './git'

import fs from 'node:fs/promises'
import path from 'node:path'

import {isStoredLargeFile, largeFilesOf} from './large-files'
import {snapshotRefs} from './snapshot-refs'
import {storeExists} from './store'

const OWN_REFS = 'refs/uz/'

interface BundleDeps {
  git: Git
  putFilesBack: (treeId: string) => void
  queue: <T>(treeId: string, work: () => Promise<T>) => Promise<T>
  storeOf: (treeId: string) => string
}

async function sizeOf(file: string) {
  const stats = await fs.lstat(file).catch(() => null)

  return stats?.isFile() ? stats.size : null
}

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

async function largeFilesIn(store: string) {
  const folder = largeFilesOf(store)
  const names = await fs.readdir(folder).catch(() => [])
  const found: {hash: string; file: string; size: number}[] = []

  for (const hash of names.filter(isStoredLargeFile)) {
    const file = path.join(folder, hash)
    const size = await sizeOf(file)

    if (size !== null) found.push({hash, file, size})
  }

  return found
}

export function createBundling({
  git,
  putFilesBack,
  queue,
  storeOf,
}: BundleDeps) {
  return {
    /**
     * Lists the large files in the same queued step, so no Snapshot lands
     * between them. False when the store has nothing to write.
     */
    async bundleStore(treeId: string, file: string) {
      putFilesBack(treeId)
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

    async storeSize(treeId: string) {
      return bytesIn(path.join(storeOf(treeId), 'objects'))
    },

    async largeFilesSize(treeId: string) {
      const found = await largeFilesIn(storeOf(treeId))

      return found.reduce((sum, {size}) => sum + size, 0)
    },
  }
}
