import type {Chosen} from '#modules/loader/main'

import {readLaunches, recordTrying} from '#modules/launches/main'
import path from 'node:path'
import {pathToFileURL} from 'node:url'

const DOWNLOAD_PAGE = 'https://unimatrixzero.dev'

export interface StartEffects {
  tell: (title: string, message: string) => void
  relaunch: () => void
  exit: (code: number) => void
  /** Runs the bundle's main by its file URL. */
  load: (url: string) => Promise<void>
}

/** Runs the chosen bundle's main, or says why nothing can run. */
export async function start(chosen: Chosen | null, effects: StartEffects) {
  if (!chosen) {
    refuse(effects)

    return
  }

  recordTrying(chosen.bundlesDir, chosen.info.version)
  await runMain(chosen, effects)
}

async function runMain(
  {asar, bundlesDir, info, builtInVersion}: Chosen,
  {tell, relaunch, exit, load}: StartEffects
) {
  try {
    await load(pathToFileURL(path.join(asar, 'main', 'dist', 'main.mjs')).href)
  } catch (error) {
    process.stderr.write(`uz-shell: ${info.version} failed: ${String(error)}\n`)

    // Only a bundle recorded as trying is rolled back by the next launch: a
    // good one would be chosen again. The built-in copy is the last resort.
    const rolledBack =
      info.version !== builtInVersion &&
      readLaunches(bundlesDir)?.trying?.version === info.version

    if (rolledBack) {
      relaunch()
    } else {
      tell(
        'Unimatrix Zero couldn’t start',
        `Reinstall it from ${DOWNLOAD_PAGE}.`
      )
    }

    exit(1)
  }
}

/** No bundle on disk checks against the key: never run one that doesn't. */
function refuse({tell, exit}: StartEffects) {
  process.stderr.write('uz-shell: no bundle passed verification\n')
  tell(
    'Unimatrix Zero couldn’t be verified',
    `Reinstall it from ${DOWNLOAD_PAGE}.`
  )
  exit(2)
}
