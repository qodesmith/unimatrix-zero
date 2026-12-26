import type {Diagnostics} from '#modules/diagnostics/main'

import fs from 'node:fs'
import path from 'node:path'

import {isAsk} from './client'

const FAILURES_ALLOWED = 3
const FAILURES_WITHIN_MS = 60_000

export interface AsksFolderDeps {
  asks: string
  now: () => number
  recordError: Diagnostics['recordError']
}

export function createAsksFolder(
  {asks, now, recordError}: AsksFolderDeps,
  onAsk: (name: string) => void
) {
  const lost = `${asks}.lost`
  /** An answered ask's folder stays until its client removes it. */
  const seen = new Set<string>()
  let status: 'watching' | 'lost' | 'stopped' = 'watching'
  let watcher: fs.FSWatcher | null = null
  let failures: number[] = []

  function tried(run: () => void) {
    try {
      run()
    } catch (error) {
      recordError(error)
    }
  }

  function pickUp(folder: string) {
    for (const name of fs.readdirSync(folder)) {
      if (isAsk(name) && !seen.has(name)) {
        seen.add(name)
        onAsk(name)
      }
    }
  }

  function scan() {
    if (status !== 'watching') return

    try {
      pickUp(asks)
    } catch (error) {
      watchAgain(error)
    }
  }

  function watch() {
    watcher = fs.watch(asks, scan)
    watcher.on('error', watchAgain)
  }

  /**
   * Moved rather than deleted: a client already waiting on its pipes would
   * wait forever once nothing can open them, and the move makes every later
   * client fail at once.
   */
  function giveUp() {
    status = 'lost'

    tried(() => {
      fs.renameSync(asks, lost)
      pickUp(lost)
    })
    tried(() => {
      fs.rmSync(asks, {recursive: true, force: true})
    })
  }

  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- anything can be thrown; it goes to Diagnostics as it is
  function watchAgain(error: unknown) {
    if (status !== 'watching') return

    recordError(error)
    watcher?.close()

    const at = now()
    failures = failures.filter(failure => at - failure < FAILURES_WITHIN_MS)
    failures.push(at)

    if (failures.length > FAILURES_ALLOWED) {
      giveUp()

      return
    }

    try {
      if (!fs.existsSync(asks)) fs.mkdirSync(asks, {mode: 0o700})

      watch()
    } catch (again) {
      recordError(again)
      giveUp()

      return
    }

    scan()
  }

  return {
    isLost: () => status === 'lost',

    pathOf: (name: string) => path.join(status === 'lost' ? lost : asks, name),

    start() {
      try {
        for (const old of [asks, lost]) {
          fs.rmSync(old, {recursive: true, force: true})
        }

        fs.mkdirSync(asks, {mode: 0o700})
        watch()
      } catch (error) {
        recordError(error)
        giveUp()
      }
    },

    stop() {
      status = 'stopped'
      watcher?.close()
      tried(() => {
        fs.rmSync(lost, {recursive: true, force: true})
      })
    },
  }
}
