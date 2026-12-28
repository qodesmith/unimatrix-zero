import type {Chosen} from '#modules/loader/main'
import type {UpdateSource} from '@uz/contract/launch'

import {readLaunches} from '#modules/launches/main'
import {
  downloadBundle,
  fetchManifest,
  newestBundle,
  saveManifest,
} from '@uz/app-bundle/download'

const WAIT_MS = 5000

interface FirstBundleOptions {
  userData: string
  generation: number
  source: UpdateSource
  waitMs?: number
}

/** True once a newer bundle than the chosen one is in place. */
export async function getFirstBundle(
  {bundlesDir, failed, info}: Chosen,
  {userData, generation, source, waitMs = WAIT_MS}: FirstBundleOptions
) {
  // Not `first`: a Mac app that moved itself to Applications has launched before.
  if (readLaunches(bundlesDir)?.good) return false

  try {
    const signal = AbortSignal.timeout(waitMs)
    const {text, manifest} = await fetchManifest(source, signal)

    const newest = newestBundle(manifest.bundles, {
      generation,
      newerThan: info.version,
      failed,
    })

    if (!newest) return false

    const downloaded = await downloadBundle(newest, {
      source,
      bundlesDir,
      signal,
    })

    saveManifest(userData, text)
    downloaded.install()

    return true
  } catch (error) {
    process.stderr.write(`uz-shell: no newer first bundle: ${String(error)}\n`)

    return false
  }
}
