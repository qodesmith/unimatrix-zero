/**
 * The built-in copy's file. Not `.asar`: inside a Mac app an `.asar` must be
 * listed in `Info.plist` (ADR 0007).
 */
export const BUILT_IN_BUNDLE = 'app.uzbundle'

export const MANIFEST_FILE = 'manifest.json'

/** Beside the built-in copy, and inside every bundle. */
export const BUNDLE_INFO = 'bundle.json'
