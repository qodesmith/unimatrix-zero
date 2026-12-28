import path from 'node:path'

export const BUILT_IN_BUNDLE = 'app.uzbundle'

export const MANIFEST_FILE = 'manifest.json'

export const BUNDLE_INFO = 'bundle.json'

/** The bundle's file name in a GitHub release. */
export const BUNDLE_ASSET = 'unimatrix-zero.asar'

export function bundlesDirOf(userData: string) {
  return path.join(userData, 'bundles')
}
