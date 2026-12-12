import {fromAny} from '@total-typescript/shoehorn'
import childProcess from 'node:child_process'
import fs from 'node:fs'
import {syncBuiltinESMExports} from 'node:module'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'

import {startAdminCommands} from './start'
import {shippedAdminExe} from './windows'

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
        // UAC says no, so the ask ends without waiting for a helper that never comes.
        done(program === shipped ? null : new Error('UAC: no'), '', '')
      }
    )
  )
  syncBuiltinESMExports()

  started = startAdminCommands({
    folder,
    arch: 'x64',
    system: {windows: {builds}},
    ask: async () => ({allowed: true, password: null}),
    replyAt: () => ({treeId: 'tree', replyId: 'reply'}),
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
    .poll(() => ran.find(run => run.program === 'powershell.exe')?.args.at(-1))
    .toContain(`-FilePath '${shipped}'`)
})
