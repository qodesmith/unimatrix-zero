import type {App} from 'electron'

import {startDiagnostics} from '#modules/diagnostics/main'
import {fromPartial} from '@total-typescript/shoehorn'
import {EventEmitter} from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, expect, it} from 'vitest'

import {openThenQuitWork} from './quit-work'

let root: string

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-quit-work-'))
})

afterEach(() => {
  fs.rmSync(root, {recursive: true, force: true})
})

function launch() {
  return startDiagnostics({
    folder: path.join(root, 'logs'),
    about: {
      appVersion: '1.2.0',
      electronVersion: '45.4.1',
      platform: 'darwin',
      arch: 'arm64',
    },
    roots: [],
    now: () => new Date('2026-12-01T09:00:00.000Z'),
  })
}

it('quits cleanly after opening the window threw, so the next launch shows no crash', () => {
  const app = new EventEmitter()
  const diagnostics = launch()

  expect(() =>
    openThenQuitWork(
      fromPartial<App>(app),
      () => {
        throw new Error('listening failed')
      },
      [() => diagnostics.quitCleanly()]
    )
  ).toThrow('listening failed')

  app.emit('will-quit')

  expect(launch().crash()).toBeNull()
})
