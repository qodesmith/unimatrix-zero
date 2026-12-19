import {bundleFolders} from '#modules/bundle-folders/main'
import {reportsChannel, takeLaunch} from '#modules/shell-launch/main'
import {DEV_MANIFEST} from '#modules/vendor-programs/main'
import {app} from 'electron'

/**
 * What the shell's loader says about this launch: the bundle's folders, its
 * product version, and for Reports where they go and the shell's generation. A
 * dev run has no loader.
 */
export function readThisLaunch(mainDist: string) {
  const launch = takeLaunch(app)

  return {
    bundle: bundleFolders(mainDist, launch ? process.resourcesPath : null),
    /** A dev run has only Electron's version. */
    appVersion: launch?.version ?? app.getVersion(),
    reports: {
      channel: reportsChannel(launch, DEV_MANIFEST),
      /** A dev run has no shell. */
      shellGeneration: launch?.generation ?? null,
    },
  }
}
