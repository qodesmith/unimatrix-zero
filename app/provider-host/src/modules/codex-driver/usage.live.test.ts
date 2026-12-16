/** Needs the pinned Codex and a signed-in `CODEX_HOME`, copied to a scratch one. */
import type {UsageReport} from '@uz/contract/providers'

import {heldIdle} from '#modules/test-idle/main'
import {fakeStore} from '#modules/test-store/main'
import {withEmptyHome} from '#modules/test-user-home/main'
import {once} from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {describe, expect, it} from 'vitest'

import {createCodexDriver, spawnCodex} from './main'
import {createRecorder} from './recording'
import {RECORDINGS} from './replay'

const folder = process.env.UZ_LIVE_CODEX_PROGRAM
const signedIn = process.env.UZ_LIVE_CODEX_HOME

describe.skipIf(!folder || !signedIn)('a live ChatGPT', () => {
  it('[records] [dep:codex-rate-limits-read] reads the plan’s windows on an app-server with no thread, each sized in minutes', async () => {
    if (!folder || !signedIn) return

    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-live-codex-'))
    fs.copyFileSync(
      path.join(signedIn, 'auth.json'),
      path.join(home, 'auth.json')
    )

    const recorder = createRecorder([
      path.join(RECORDINGS, 'usage-read.ndjson'),
    ])

    const start = process.env.UZ_RECORD === 'yes' ? recorder.spawn : spawnCodex

    const idle = heldIdle()
    const exits: Promise<unknown>[] = []

    const driver = createCodexDriver({
      store: fakeStore().client,
      spawn: (command, options) => {
        const child = start(command, options)
        exits.push(once(child, 'exit').catch(() => undefined))

        return child
      },
      env: withEmptyHome(),
      whenIdle: idle.whenIdle,
    })

    const reports: UsageReport[] = []
    driver.onUsage(report => reports.push(report))

    try {
      await driver.readUsage(
        {
          program: {
            path: folder,
            build: {
              url: 'https://example.com/codex.tar.gz',
              sha256: '0'.repeat(64),
              size: 1,
              archive: {format: 'tar.gz', entrypoint: 'bin/codex-app-server'},
            },
          },
          configDir: home,
        },
        false
      )

      expect(reports).toHaveLength(1)
      const [read] = reports
      expect(read?.partial).toBe(false)
      expect(read?.windows.length).toBeGreaterThan(0)

      for (const window of read?.windows ?? []) {
        expect(window.minutes).toBeGreaterThan(0)
        expect(window.resetsAt).not.toBeNull()
      }

      idle.pass()
      await Promise.all(exits)
    } finally {
      fs.rmSync(home, {recursive: true, force: true})
    }
  }, 120_000)
})
