import type {Diagnostics} from '#modules/diagnostics/main'

import fs from 'node:fs'
import path from 'node:path'

import {isAsk} from './client'

const FAILURES_ALLOWED = 3
const FAILURES_WITHIN_MS = 60_000
const HEARD_YET_MS = 100

export interface AsksFolderDeps {
  asks: string
  now: () => number
  wait: (ms: number) => Promise<void>
  recordError: Diagnostics['recordError']
}

export function createAsksFolder(
  {asks, now, wait, recordError}: AsksFolderDeps,
  onAsk: (name: string) => void
) {
  /** An answered ask's folder stays until its client removes it. */
  const seen = new Set<string>()
  let ended = false
  let watcher: fs.FSWatcher | null = null
  let failures: number[] = []

  function end() {
    ended = true
    watcher?.close()
  }

  /** With no asks folder, a waiting client and every later one ends. */
  function giveUp() {
    end()

    try {
      fs.rmSync(asks, {recursive: true, force: true, maxRetries: 3})
    } catch (error) {
      recordError(error)
    }
  }

  function scan() {
    if (ended) return

    try {
      for (const name of fs.readdirSync(asks)) {
        if (isAsk(name) && !seen.has(name)) {
          seen.add(name)
          onAsk(name)
        }
      }
    } catch (error) {
      watchAgain(error)
    }
  }

  function poke() {
    const file = path.join(asks, 'poke')

    try {
      fs.writeFileSync(file, '', {flag: 'wx'})
      fs.rmSync(file, {force: true})
    } catch {
      // The scan that follows finds a missing folder; a full disk is no failure.
    }
  }

  /**
   * On macOS a new watch misses what happens before it is live, a deleted
   * folder included, so this looks until the watch reports its first change.
   */
  function watch() {
    let heard = false

    const current = fs.watch(asks, () => {
      heard = true
      scan()
    })

    current.on('error', watchAgain)

    watcher = current

    function settled() {
      return heard || ended || watcher !== current
    }

    async function lookUntilHeard() {
      while (!settled()) {
        poke()
        scan()
        await wait(HEARD_YET_MS)
      }
    }

    void lookUntilHeard()
  }

  /**
   * Linux's asks folder is in the shared `/tmp`, so another user can make one
   * where ours was, and an ask in it would raise a card.
   */
  function makeOrKeep() {
    try {
      fs.mkdirSync(asks, {mode: 0o700})
    } catch (error) {
      const found = fs.lstatSync(asks)

      const ours =
        found.isDirectory() &&
        found.uid === process.getuid?.() &&
        // oxlint-disable-next-line no-bitwise -- a file mode is a bit field
        (found.mode & 0o077) === 0

      if (!ours) throw error
    }
  }

  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- anything can be thrown; it goes to Diagnostics as it is
  function watchAgain(error: unknown) {
    if (ended) return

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
      makeOrKeep()
      watch()
    } catch (watchError) {
      recordError(watchError)
      giveUp()
    }
  }

  return {
    start() {
      try {
        fs.rmSync(asks, {recursive: true, force: true})
        fs.mkdirSync(asks, {mode: 0o700})
        watch()
      } catch (error) {
        recordError(error)
        giveUp()
      }
    },

    stop: end,
  }
}
