import type {Chosen} from '#modules/loader/main'

import {readLaunches, recordGood} from '#modules/launches/main'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {start} from './main'

let folder: string

beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-start-'))
  vi.spyOn(process.stderr, 'write').mockReturnValue(true)
})

afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(folder, {recursive: true, force: true})
})

function chosenOf(version: string, builtInVersion = '1.0.0'): Chosen {
  return {
    asar: path.join(folder, `${version}.asar`),
    bundlesDir: folder,
    info: {version, commit: 'a'.repeat(40), minShell: 1},
    manifest: null,
    first: false,
    builtInVersion,
  }
}

async function loads() {
  // Main ran and returned.
}

async function throws() {
  await Promise.resolve()

  throw new Error('boom')
}

function effects(load: () => Promise<void> = loads) {
  return {
    tell: vi.fn<(title: string, message: string) => void>(),
    relaunch: vi.fn<() => void>(),
    exit: vi.fn<(code: number) => void>(),
    load,
  }
}

describe('what the shell does when a bundle will not run', () => {
  it('says it couldn’t be verified and exits 2 when no bundle verifies', async () => {
    const fx = effects()

    await start(null, fx)

    expect(fx.tell).toHaveBeenCalledExactlyOnceWith(
      'Unimatrix Zero couldn’t be verified',
      'Reinstall it from https://unimatrixzero.dev.'
    )
    expect(fx.exit).toHaveBeenCalledExactlyOnceWith(2)
  })

  it('says it couldn’t start, and does not relaunch, when the built-in copy’s main throws', async () => {
    const fx = effects(throws)

    await start(chosenOf('1.0.0'), fx)

    expect(fx.tell).toHaveBeenCalledExactlyOnceWith(
      'Unimatrix Zero couldn’t start',
      'Reinstall it from https://unimatrixzero.dev.'
    )
    expect(fx.relaunch).not.toHaveBeenCalled()
    expect(fx.exit).toHaveBeenCalledExactlyOnceWith(1)
  })

  it('relaunches, with no dialog, when a bundle still being tried throws', async () => {
    const fx = effects(throws)

    await start(chosenOf('1.1.0'), fx)

    expect(fx.relaunch).toHaveBeenCalledOnce()
    expect(fx.tell).not.toHaveBeenCalled()
    expect(fx.exit).toHaveBeenCalledExactlyOnceWith(1)
  })

  it('says it couldn’t start, rather than relaunch forever, when the last good bundle throws', async () => {
    recordGood(folder, '1.1.0')
    const fx = effects(throws)

    await start(chosenOf('1.1.0'), fx)

    expect(fx.tell).toHaveBeenCalledExactlyOnceWith(
      'Unimatrix Zero couldn’t start',
      'Reinstall it from https://unimatrixzero.dev.'
    )
    expect(fx.relaunch).not.toHaveBeenCalled()
  })

  it('marks the bundle as trying before it runs main', async () => {
    let tryingWhenRun: string | undefined

    const fx = effects(async () => {
      tryingWhenRun = readLaunches(folder)?.trying?.version

      await Promise.resolve()
    })

    await start(chosenOf('1.1.0'), fx)

    expect(tryingWhenRun).toBe('1.1.0')
    expect(fx.exit).not.toHaveBeenCalled()
  })
})
