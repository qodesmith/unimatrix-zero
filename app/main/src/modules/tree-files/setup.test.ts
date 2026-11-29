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

    const failure = await runSetup(
      process.platform,
      'sleep 600 > /dev/null 2>&1 & echo $! > started.pid; wait',
      folder,
      2000
    )

    const started = Number(
      fs.readFileSync(path.join(folder, 'started.pid'), 'utf8')
    )

    expect(failure).toMatch(/^stopped after /)
    await expect.poll(() => isRunning(started)).toBe(false)
  }
)
