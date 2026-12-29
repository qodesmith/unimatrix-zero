import {BUNDLE_INFO, bundlesDirOf, compareVersions} from '@uz/app-bundle'
import {BundleInfoSchema} from '@uz/contract/manifest'
import fs from 'node:fs'
import path from 'node:path'
// Electron's own `fs` takes any path ending in `.asar` for an archive.
import wholeFiles from 'original-fs'

interface OldBundlesOptions {
  userData: string
  resources: string
  version: string
}

const BUNDLE_FILE = /^(.+)\.asar(?:\.sig)?$/

function tried(run: () => void) {
  try {
    run()
  } catch (error) {
    process.stderr.write(`Old bundles: ${String(error)}\n`)
  }
}

/**
 * Call it only once the running bundle is good: until then a rollback needs the
 * older ones (ADR 0007).
 */
export function removeOldBundles({
  userData,
  resources,
  version: running,
}: OldBundlesOptions) {
  tried(() => {
    const bundlesDir = bundlesDirOf(userData)

    // The shell copies the built-in bundle back on every launch it's missing.
    const builtIn = BundleInfoSchema.parse(
      JSON.parse(
        fs.readFileSync(path.join(resources, 'bundle', BUNDLE_INFO), 'utf8')
      )
    ).version

    for (const name of fs.readdirSync(bundlesDir)) {
      const version = BUNDLE_FILE.exec(name)?.[1]

      if (
        version !== undefined &&
        version !== builtIn &&
        compareVersions(version, running) < 0
      ) {
        tried(() => {
          wholeFiles.rmSync(path.join(bundlesDir, name), {force: true})
        })
      }
    }
  })
}
