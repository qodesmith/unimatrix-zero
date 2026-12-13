import type {Git} from './git'

import {snapshotRefs} from './snapshot-refs'
import {storeExists} from './store'

const OWN_REFS = 'refs/uz/'

interface BundleDeps {
  git: Git
  queue: <T>(treeId: string, work: () => Promise<T>) => Promise<T>
  storeOf: (treeId: string) => string
}

export function createBundling({git, queue, storeOf}: BundleDeps) {
  return {
    /**
     * Writes the Tree's store to `file` as a git bundle of the app's own refs,
     * between Snapshots. False when it has none to write.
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

        return true
      })
    },
  }
}
