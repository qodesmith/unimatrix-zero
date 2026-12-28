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
  signal?: AbortSignal
}

/** True once a newer bundle than the chosen one is in place. */
export async function getFirstBundle(
  {bundlesDir, failed, info}: Chosen,
  {
    userData,
    generation,
    source,
    signal = AbortSignal.timeout(WAIT_MS),
  }: FirstBundleOptions
) {
  // Not `first`: a Mac app that moved itself to Applications has launched before.
  const launches = readLaunches(bundlesDir)

  if (launches?.good) return false

  try {
    const {text, manifest} = await fetchManifest(source, signal)

    // A stale answer must not replace a newer saved manifest (ADR 0007).
    if (manifest.sequence < (launches?.sequence ?? 0)) return false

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
