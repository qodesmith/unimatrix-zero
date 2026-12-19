import path from 'node:path'

/**
 * `mainDist` is the folder main's bundle runs from. `resources` is the
 * installed shell's resources folder, null in a checkout.
 */
export function bundleFolders(mainDist: string, resources: string | null) {
  function inApp(...parts: string[]) {
    return path.join(mainDist, '..', '..', ...parts)
  }

  // Native programs ship in the shell, not the bundle (ADR 0007).
  function shipped(program: string) {
    return resources
      ? path.join(resources, program)
      : inApp('..', 'shell', program, 'dist')
  }

  return {
    appFolder: inApp(),
    preloadPath: inApp('preload', 'dist', 'preload.cjs'),
    extractionPreloadPath: inApp('preload', 'dist', 'extraction.cjs'),
    rendererDist: inApp('renderer', 'dist'),
    extractorDist: inApp('extractor', 'dist'),
    hostsDist: inApp('provider-host', 'dist'),
    migrationsFolder: path.join(mainDist, '..', 'drizzle'),
    gitExes: shipped('git-exe'),
    adminExes: shipped('admin-exe'),
  }
}
