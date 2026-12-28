import {bundleFolders} from '#modules/bundle-folders/main'
import {reportsChannel, takeLaunch} from '#modules/shell-launch/main'
import {DEV_MANIFEST} from '#modules/vendor-programs/main'
import {app} from 'electron'

export type ThisLaunch = ReturnType<typeof readThisLaunch>

export function readThisLaunch(mainDist: string) {
  const launch = takeLaunch(app)

  const appVersion = launch?.version ?? app.getVersion()
  const {claude, codex, git} = DEV_MANIFEST.vendorPrograms

  return {
    launch,
    bundle: bundleFolders(mainDist, launch ? process.resourcesPath : null),
    appVersion,
    about: {
      version: appVersion,
      shell: launch?.generation ?? null,
      programs: {
        claude: claude.version,
        codex: codex.version,
        git: git.version,
      },
    },
    reports: {
      channel: reportsChannel(launch, DEV_MANIFEST),
      shellGeneration: launch?.generation ?? null,
    },
  }
}
