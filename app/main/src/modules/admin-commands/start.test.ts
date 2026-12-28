import {fromAny} from '@total-typescript/shoehorn'
import childProcess from 'node:child_process'
import fs from 'node:fs'
import {syncBuiltinESMExports} from 'node:module'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {unixClientFile} from './client'
import {startAdminCommands} from './start'
import {runUnixClient} from './test-client'
import {shippedAdminExe} from './windows'

describe('on Windows', () => {
  let folder: string
  let shipped: string
  let ran: {program: string; args: readonly string[]}[]
  let started: ReturnType<typeof startAdminCommands>

  beforeEach(() => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-admin-start-'))
    const builds = path.join(root, 'builds')

    folder = path.join(root, 'folder')
    fs.mkdirSync(folder)
    shipped = shippedAdminExe(builds, 'x64')
    fs.mkdirSync(path.dirname(shipped), {recursive: true})
    fs.writeFileSync(shipped, 'shipped')
    ran = []

    vi.spyOn(childProcess, 'execFile').mockImplementation(
      fromAny(
        (
          program: string,
          args: readonly string[],
          _options: childProcess.ExecFileOptions,
          done: (error: Error | null, stdout: string, stderr: string) => void
        ) => {
          ran.push({program, args})
          done(program === shipped ? null : new Error('UAC: no'), '', '')
        }
      )
    )
    syncBuiltinESMExports()

    started = startAdminCommands({
      folder,
      system: {windows: {builds, arch: 'x64'}},
      ask: async () => ({allowed: true, password: null}),
      replyAt: () => ({treeId: 'tree', replyId: 'reply'}),
      recordError: () => {},
    })
  })

  afterEach(() => {
    started.stop()
    vi.restoreAllMocks()
    syncBuiltinESMExports()
  })

  it('opens the pipe to commands under MXC with the uz-admin.exe the app shipped', async () => {
    await expect.poll(() => ran.map(run => run.program)).toEqual([shipped])
  })

  it('asks UAC for the uz-admin.exe the app shipped', async () => {
    const {pipe} = JSON.parse(
      fs.readFileSync(path.join(folder, 'uz-admin.json'), 'utf8')
    ) as {pipe: string}

    net
      .connect(pipe)
      .end(
        `${JSON.stringify({role: 'ask', cwd: String.raw`C:\tree`, args: ['net', 'session']})}\n`
      )

    await expect
      .poll(() =>
        ran.find(run => run.program === 'powershell.exe')?.args.at(-1)
      )
      .toContain(`-FilePath '${shipped}'`)
  })
})

describe.skipIf(process.platform === 'win32')('on macOS and Linux', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('has uz-admin say it can’t reach the app when the watch fails at startup, over an earlier launch’s client script', async () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-admin-start-'))
    const client = unixClientFile(folder)
    const recorded: unknown[] = []

    fs.writeFileSync(client, '#!/bin/sh\nexit 9\n')

    vi.spyOn(fs, 'watch').mockImplementation(() => {
      throw new Error('EMFILE')
    })

    const started = startAdminCommands({
      folder,
      system: {asks: path.join(folder, 'asks')},
      ask: async () => ({allowed: false}),
      replyAt: () => null,
      recordError: error => {
        recorded.push(error)
      },
    })

    const result = await runUnixClient(folder, ['whoami']).result()

    started.stop()

    expect(result.code).toBe(1)
    expect(result.stderr).toBe(
      "uz-admin: can't reach Unimatrix Zero, so it can't ask for admin rights. Tell the user to quit and reopen the app.\n"
    )
    expect(recorded).toEqual([new Error('EMFILE')])
  })

  it('lets the app open when the old asks folder can’t be removed', () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-admin-start-'))
    const recorded: unknown[] = []

    vi.spyOn(fs, 'rmSync').mockImplementation(() => {
      throw new Error('EPERM')
    })

    startAdminCommands({
      folder,
      system: {asks: path.join(folder, 'asks')},
      ask: async () => ({allowed: false}),
      replyAt: () => null,
      recordError: error => {
        recorded.push(error)
      },
    }).stop()

    expect(recorded).toEqual([new Error('EPERM'), new Error('EPERM')])
  })

  it('records the error when the client script can’t be written', () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-admin-start-'))
    const recorded: unknown[] = []

    fs.mkdirSync(unixClientFile(folder))

    startAdminCommands({
      folder,
      system: {asks: path.join(folder, 'asks')},
      ask: async () => ({allowed: false}),
      replyAt: () => null,
      recordError: error => {
        recorded.push(error)
      },
    }).stop()

    expect(recorded).toEqual([expect.objectContaining({code: 'EISDIR'})])
  })
})
