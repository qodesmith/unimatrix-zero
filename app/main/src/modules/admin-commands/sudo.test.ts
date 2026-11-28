import type {AdminAskRequest, AdminAskResult} from '#modules/admin-asks/main'
import type {ProcessInfo} from './processes'

import {ADMIN_TOKEN_VARIABLE} from '@uz/contract/host'
import {spawn} from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'

import {askpassFile} from './askpass'
import {createAdminCommands, replyRunningAt} from './sudo'

const TOKEN = 'the-token'
const SUDO_PID = 700_001
const SHELL_PID = 700_002
const REPLY = {treeId: 'tree', replyId: 'reply'}

const SUDO: ProcessInfo = {
  parentPid: SHELL_PID,
  userId: 0,
  program: '/usr/bin/sudo',
}

interface Rig {
  folder: string
  asks: AdminAskRequest[]
  answers: AdminAskResult[]
  forgotten: number
  withdrawn: number
  running: Set<number>
  parent: ProcessInfo
  replyAt: string[]
  commands: ReturnType<typeof createAdminCommands>
}

let rig: Rig

beforeEach(() => {
  const folder = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), 'uz-admin-')),
    'asks'
  )

  const state: Omit<Rig, 'commands'> = {
    folder,
    asks: [],
    answers: [],
    forgotten: 0,
    withdrawn: 0,
    running: new Set([SUDO_PID, SHELL_PID]),
    parent: SUDO,
    replyAt: [],
  }

  const commands = createAdminCommands({
    folder,
    token: TOKEN,
    platform: 'darwin',
    ask: async request => {
      state.asks.push(request)

      const answer = state.answers.shift()

      if (answer) return answer

      // With no answer lined up, the card waits until its command is gone.
      return new Promise<AdminAskResult>(resolve => {
        request.gone?.addEventListener('abort', () => {
          state.withdrawn++
          resolve({allowed: false})
        })
      })
    },
    replyAt: cwd => {
      state.replyAt.push(cwd)

      return REPLY
    },
    inspect: async pid =>
      pid === SUDO_PID
        ? state.parent
        : {parentPid: SUDO_PID, userId: 501, program: '/bin/sh'},
    commandLineOf: async () => 'sudo -A whoami',
    isRunning: pid => state.running.has(pid) || isAlive(pid),
    forget: async () => {
      state.forgotten++
    },
    wait: async ms =>
      new Promise(resolve => {
        setTimeout(resolve, ms)
      }),
  })

  commands.start()
  rig = Object.assign(state, {commands})
})

afterEach(async () => {
  await rig.commands.stop()
})

function isAlive(pid: number) {
  if (pid === SUDO_PID || pid === SHELL_PID) return false

  try {
    process.kill(pid, 0)

    return true
  } catch {
    return false
  }
}

interface Ran {
  code: number | null
  stdout: string
  stderr: string
}

/** Stands in for `sudo`: runs the helper as `sudo` does and reads its answer. */
async function runHelper(token = TOKEN, cwd = os.tmpdir()) {
  return new Promise<Ran>(resolve => {
    const child = spawn('/bin/sh', [askpassFile(rig.folder), 'Password:'], {
      cwd,
      env: {PATH: process.env.PATH, PWD: cwd, [ADMIN_TOKEN_VARIABLE]: token},
    })

    let stdout = ''
    let stderr = ''
    child.stdout.on('data', chunk => (stdout += String(chunk)))
    child.stderr.on('data', chunk => (stderr += String(chunk)))
    child.on('close', code => {
      resolve({code, stdout, stderr})
    })
  })
}

describe.skipIf(process.platform === 'win32')('the sudo helper', () => {
  it('prints the password the user gave on the card, for sudo to read', async () => {
    rig.answers.push({allowed: true, password: 'hunter2 with spaces\\'})

    await expect(runHelper()).resolves.toEqual({
      code: 0,
      stdout: 'hunter2 with spaces\\\n',
      stderr: '',
    })
  })

  it('names the sudo call on the card, in the Reply whose command runs in that folder', async () => {
    rig.answers.push({allowed: false})
    await runHelper(TOKEN, os.tmpdir())

    expect(rig.asks).toMatchObject([
      {...REPLY, command: 'sudo -A whoami', asksPassword: true, again: false},
    ])
    expect(rig.asks).toHaveLength(1)
    expect(rig.replyAt).toEqual([os.tmpdir()])
  })

  it('fails with no password on Deny', async () => {
    rig.answers.push({allowed: false})

    await expect(runHelper()).resolves.toEqual({
      code: 1,
      stdout: '',
      stderr: '',
    })
  })

  it('takes the card away once the command that asked is killed', async () => {
    const child = spawn('/bin/sh', [askpassFile(rig.folder), 'Password:'], {
      env: {PATH: process.env.PATH, [ADMIN_TOKEN_VARIABLE]: TOKEN},
    })

    await expect.poll(() => rig.asks).toHaveLength(1)
    expect(rig.withdrawn).toBe(0)

    child.kill('SIGKILL')

    await expect.poll(() => rig.withdrawn).toBe(1)
  })

  it('raises no card for a program without the token', async () => {
    rig.answers.push({allowed: true, password: 'hunter2'})

    await expect(runHelper('a-guess')).resolves.toMatchObject({
      code: 1,
      stdout: '',
    })
    expect(rig.asks).toEqual([])
  })

  it('gives no password to a command that runs the helper itself, and raises no card', async () => {
    rig.answers.push({allowed: true, password: 'hunter2'})
    rig.parent = {parentPid: 1, userId: 501, program: '/bin/zsh'}

    const ran = await runHelper()

    expect(ran).toMatchObject({code: 1, stdout: ''})
    expect(ran.stderr).toContain('sudo alone')
    expect(rig.asks).toEqual([])
  })

  it('gives no password to a program named sudo that runs as the user', async () => {
    rig.answers.push({allowed: true, password: 'hunter2'})
    rig.parent = {...SUDO, userId: 501}

    await expect(runHelper()).resolves.toMatchObject({code: 1, stdout: ''})
    expect(rig.asks).toEqual([])
  })

  it('says the password was wrong when the same sudo asks again', async () => {
    rig.answers.push(
      {allowed: true, password: 'wrong'},
      {allowed: true, password: 'right'}
    )

    await runHelper()
    await runHelper()

    expect(rig.asks.map(({again}) => again)).toEqual([false, true])
  })

  it('has sudo forget the password once the allowed sudo ends, and again once its shell does', async () => {
    rig.answers.push({allowed: true, password: 'hunter2'})
    await runHelper()

    expect(rig.forgotten).toBe(0)

    rig.running.delete(SUDO_PID)
    await expect.poll(() => rig.forgotten).toBe(1)

    rig.running.delete(SHELL_PID)
    await expect.poll(() => rig.forgotten).toBe(2)
  })

  it('has sudo forget nothing after a Deny', async () => {
    rig.answers.push({allowed: false})
    await runHelper()
    rig.running.clear()
    await rig.commands.stop()

    expect(rig.forgotten).toBe(0)
  })

  it('has sudo forget the password when the app quits while an allowed command runs', async () => {
    rig.answers.push({allowed: true, password: 'hunter2'})
    await runHelper()
    await rig.commands.stop()

    expect(rig.forgotten).toBeGreaterThan(0)
  })
})

function folderFor(treeId: string) {
  return path.join('/trees', treeId)
}

describe('placing a sudo call in a Reply', () => {
  const inA = {treeId: 'a', replyId: 'reply-a'}
  const inB = {treeId: 'b', replyId: 'reply-b'}
  const streaming = [inA, inB]

  it('picks the Reply of the Tree whose folder the command runs in, or under', () => {
    expect(
      replyRunningAt(streaming, folderFor, path.join('/trees', 'b', 'src'))
    ).toBe(inB)
  })

  it('picks the one streaming Reply for a command that moved out of its folder, and none when two are streaming', () => {
    expect(replyRunningAt([inA], folderFor, '/etc')).toBe(inA)
    expect(replyRunningAt(streaming, folderFor, '/etc')).toBeNull()
    expect(replyRunningAt(streaming, folderFor, '/trees/abc')).toBeNull()
  })
})
