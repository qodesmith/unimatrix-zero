import type {Found} from './main'
import type {UpdateSource} from '@uz/contract/launch'
import type {ListedBundle, SignedManifest} from '@uz/contract/manifest'
import type {ProgramTarget} from '@uz/vendor-program'

import {bundlesDirOf, compareVersions} from '@uz/app-bundle'
import {
  downloadBundle,
  fetchManifest,
  newestBundle,
  saveManifest,
} from '@uz/app-bundle/download'
import {
  getProgramReady,
  programIsIntact,
  removeProgram,
  requireSpace,
} from '@uz/vendor-program'

const MANIFEST_WAIT_MS = 30_000

interface BundleUpdatesOptions {
  source: UpdateSource
  userData: string
  version: string
  generation: number
  failed: string[]
  manifest: SignedManifest | null
  programsFor: (bundle: ListedBundle) => ProgramTarget[]
  onManifest: () => void
  /** Settles once the downloads the app starts without a click are over. */
  ownDownloads: () => Promise<void>
  getProgram?: typeof getProgramReady
}

async function missingOf(programs: ProgramTarget[]) {
  const missing: ProgramTarget[] = []

  for (const program of programs) {
    if (!(await programIsIntact(program))) missing.push(program)
  }

  return missing
}

function blockedBy(newer: ListedBundle[], generation: number) {
  if (newer.length === 0) return null

  return newer.some(({minShell}) => minShell > generation)
    ? 'needs-reinstall'
    : 'failed-here'
}

export function bundleUpdates({
  source,
  userData,
  version,
  generation,
  failed,
  manifest: saved,
  programsFor,
  onManifest,
  ownDownloads,
  getProgram = getProgramReady,
}: BundleUpdatesOptions) {
  let newest = saved

  async function download(
    bundle: ListedBundle,
    onPercent: (percent: number) => void
  ) {
    const {signal} = new AbortController()
    const bundlesDir = bundlesDirOf(userData)

    // Two downloads of one program would write over each other.
    await ownDownloads()

    const programs = await missingOf(programsFor(bundle))

    const total = programs.reduce(
      (sum, {build}) => sum + build.size,
      bundle.size
    )

    let done = 0

    function received(bytes: number) {
      onPercent(Math.floor(((done + bytes) / total) * 100))
    }

    await requireSpace(bundlesDir, total)

    const downloaded = await downloadBundle(bundle, {
      source,
      bundlesDir,
      signal,
      onReceived: received,
    })

    done += bundle.size

    try {
      for (const program of programs) {
        await removeProgram(program)

        for await (const {receivedBytes} of getProgram(program, {signal})) {
          received(receivedBytes)
        }

        done += program.build.size
      }

      // Last: the next launch runs the bundle, and needs its programs.
      downloaded.install()
    } finally {
      downloaded.discard()
    }
  }

  return {
    manifest: () => newest,

    async find(): Promise<Found> {
      const {text, manifest} = await fetchManifest(
        source,
        AbortSignal.timeout(MANIFEST_WAIT_MS)
      )

      // The site can serve the previous manifest for minutes after a release.
      if (!newest || manifest.sequence > newest.sequence) {
        saveManifest(userData, text)
        newest = manifest
        onManifest()
      }

      const {bundles} = newest

      const bundle = newestBundle(bundles, {
        generation,
        newerThan: version,
        failed,
      })

      return {
        blocked: bundle
          ? null
          : blockedBy(
              bundles.filter(
                listed => compareVersions(listed.version, version) > 0
              ),
              generation
            ),
        update: bundle
          ? {
              version: bundle.version,
              download: async onPercent => download(bundle, onPercent),
              hasPrograms: async () =>
                (await missingOf(programsFor(bundle))).length === 0,
            }
          : null,
      }
    },
  }
}
