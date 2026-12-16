import path from 'node:path'

/** `mainDist` is the folder main's bundle runs from. */
export function bundleFolders(mainDist: string) {
  function inApp(...parts: string[]) {
    return path.join(mainDist, '..', '..', ...parts)
  }

  return {
    appFolder: inApp(),
    preloadPath: inApp('preload', 'dist', 'preload.cjs'),
    extractionPreloadPath: inApp('preload', 'dist', 'extraction.cjs'),
    rendererDist: inApp('renderer', 'dist'),
    extractorDist: inApp('extractor', 'dist'),
    hostsDist: inApp('provider-host', 'dist'),
    migrationsFolder: path.join(mainDist, '..', 'drizzle'),
    // Only in a checkout: a packaged app must ship these and read them from
    // its resources.
    gitExes: inApp('..', 'shell', 'git-exe', 'dist'),
    adminExes: inApp('..', 'shell', 'admin-exe', 'dist'),
  }
}
