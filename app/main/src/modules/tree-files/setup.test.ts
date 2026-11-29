import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'

import {runSetup} from './setup'

let folder: string

function isRunning(pid: number) {
  try {
    process.kill(pid, 0)

    return true
  } catch {
    return false
  }
}

beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-setup-'))
})

afterEach(() => {
  vi.unstubAllEnvs()
  fs.rmSync(folder, {recursive: true, force: true})
})

it.skipIf(process.platform === 'win32')(
  'stops what a Setup command started along with it once it runs too long, and says so',
  async () => {
    vi.stubEnv('SHELL', '/bin/sh')

    const pidFile = path.join(folder, 'started.pid')
    const stops: (() => void)[] = []

    const failure = runSetup(
      process.platform,
      'sleep 600 > /dev/null 2>&1 & echo $! > started.pid; wait',
      folder,
      stop => {
        stops.push(stop)

        return () => undefined
      }
    )

    await expect
      .poll(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8'))
      .toMatch(/^\d+\n$/)

    const started = Number(fs.readFileSync(pidFile, 'utf8'))

    for (const stop of stops) stop()

    await expect(failure).resolves.toMatch(/^stopped after /)
    await expect.poll(() => isRunning(started)).toBe(false)
  }
)
