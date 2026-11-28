import type {AdminAskRequest, AdminAskResult} from '#modules/admin-asks/main'
import type {AdminRun, AdminRunResult} from './as-admin'

import {spawn} from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'

import {unixClientFile, writeUnixClient} from './client'
import {createUnixAdmin} from './unix'

const REPLY = {treeId: 'tree', replyId: 'reply'}

interface Card {
  request: AdminAskRequest
  answer: (result: AdminAskResult) => void
}

let base: string
let asks: string
let tree: string
let cards: Card[]
let runs: AdminRun[]
let ran: (run: AdminRun) => AdminRunResult
let admin: ReturnType<typeof createUnixAdmin>

function allow(password: string): AdminAskResult {
  return {allowed: true, password}
}

/** Runs the client the app wrote, as a command of the AI's would. */
function client(args: string[], cwd = tree) {
  const child = spawn('/bin/sh', [unixClientFile(base), ...args], {
    cwd,
    env: {PATH: process.env.PATH, PWD: cwd},
  })

  let stdout = ''
  let stderr = ''

  child.stdout.on('data', chunk => {
    stdout += String(chunk)
  })
  child.stderr.on('data', chunk => {
    stderr += String(chunk)
  })

  const ended = new Promise<{code: number | null}>(resolve => {
    child.on('close', code => {
      resolve({code})
    })
  })

  return {
    child,
    async result() {
      return {...(await ended), stdout, stderr}
    },
  }
}

async function cardNumber(count: number) {
  await expect.poll(() => cards.length).toBe(count)

  const card = cards[count - 1]

  if (!card) throw new Error('no card')

  return card
}

beforeEach(() => {
  base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'uz-unix-')))
  asks = path.join(base, 'asks')
  tree = path.join(base, 'tree')
  fs.mkdirSync(tree)
  cards = []
  runs = []
  ran = () => ({started: true, exit: 0})

  admin = createUnixAdmin({
    asks,
    ask: async request =>
      new Promise(resolve => {
        cards.push({request, answer: resolve})
        request.gone?.addEventListener('abort', () => {
          resolve({allowed: false})
        })
      }),
    replyAt: folder => (folder === tree ? REPLY : null),
    run: async run => {
      runs.push(run)

      return ran(run)
    },
    newMark: () => `mark-${runs.length}`,
    wait: async ms =>
      new Promise(resolve => {
        setTimeout(resolve, ms)
      }),
  })

  admin.start()
  writeUnixClient(base, asks)
})

afterEach(() => {
  admin.stop()
})

describe.skipIf(process.platform === 'win32')('uz-admin', () => {
  it('raises a card that names the command and asks for the password, in the Reply its folder belongs to', async () => {
    const asking = client(['networksetup', '-setdnsservers', 'Wi-Fi', 'a b'])
    const card = await cardNumber(1)

    expect(card.request).toMatchObject({
      ...REPLY,
      command: 'networksetup -setdnsservers Wi-Fi "a b"',
      asksPassword: true,
    })
    expect(card.request).not.toHaveProperty('again')
    expect(runs).toEqual([])

    card.answer({allowed: false})
    await asking.result()
  })

  it('runs an allowed command with the card’s password, and hands its output, errors and exit code back', async () => {
    ran = ({stdout, stderr}) => {
      stdout.write('to stdout\n')
      stderr.write('to stderr\n')

      return {started: true, exit: 7}
    }

    const asking = client(['printf', '%s', 'it’s', 'two\nlines'])

    ;(await cardNumber(1)).answer(allow('hunter2'))

    expect(await asking.result()).toEqual({
      code: 7,
      stdout: 'to stdout\n',
      stderr: 'to stderr\n',
    })
    expect(runs).toEqual([
      expect.objectContaining({
        args: ['printf', '%s', 'it’s', 'two\nlines'],
        cwd: tree,
        password: 'hunter2',
        mark: 'mark-0',
      }),
    ])
  })

  it('fails the command, and runs nothing, on a Deny', async () => {
    const asking = client(['whoami'])

    ;(await cardNumber(1)).answer({allowed: false})

    expect(await asking.result()).toEqual({
      code: 1,
      stdout: '',
      stderr: 'uz-admin: the user said no on the card.\n',
    })
    expect(runs).toEqual([])
  })

  it('asks again after a wrong password, three times in all, then fails the command with what sudo said, its prompt left out', async () => {
    ran = () => ({
      started: false,
      said: '[sudo] password for sam: Sorry, try again.',
    })

    const asking = client(['whoami'])

    ;(await cardNumber(1)).answer(allow('one'))

    const second = await cardNumber(2)

    expect(second.request).toMatchObject({again: true})
    second.answer(allow('two'))
    ;(await cardNumber(3)).answer(allow('three'))

    const result = await asking.result()

    expect(result.code).toBe(1)
    expect(result.stderr).toContain(
      'sudo didn’t take the password, so the command didn’t run. It said: Sorry, try again.'
    )
    expect(result.stderr).not.toContain('[sudo]')
    expect(runs.map(run => run.password)).toEqual(['one', 'two', 'three'])
    expect(cards).toHaveLength(3)
  })

  it('runs the command once a later password is right', async () => {
    ran = ({password}) =>
      password === 'right'
        ? {started: true, exit: 0}
        : {started: false, said: 'Sorry, try again.'}

    const asking = client(['whoami'])

    ;(await cardNumber(1)).answer(allow('wrong'))
    ;(await cardNumber(2)).answer(allow('right'))

    expect((await asking.result()).code).toBe(0)
    expect(cards).toHaveLength(2)
  })

  it.each([
    '[sudo] password for sam: sam is not in the sudoers file.',
    "[sudo] password for sam: Sorry, user sam is not allowed to execute '/bin/sh' as root on mac.",
    "sudo: I'm sorry sam. I'm afraid I can't do that",
    'sudo: Sorry, user sam may not run /bin/sh on ubuntu.',
  ])(
    'says so, and doesn’t ask again, for an account that can’t use sudo: %s',
    async said => {
      ran = () => ({started: false, said})

      const asking = client(['whoami'])

      ;(await cardNumber(1)).answer(allow('hunter2'))

      const result = await asking.result()

      expect(result.code).toBe(1)
      expect(result.stderr).toContain('can’t use sudo')
      expect(cards).toHaveLength(1)
    }
  )

  it('says so, and doesn’t ask again, where the computer has no sudo', async () => {
    ran = () => ({started: false, missing: true})

    const asking = client(['whoami'])

    ;(await cardNumber(1)).answer(allow('hunter2'))

    const result = await asking.result()

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('has no sudo at /usr/bin/sudo')
    expect(cards).toHaveLength(1)
  })

  it('says why, and doesn’t ask again, when sudo couldn’t start', async () => {
    ran = () => ({started: false, failed: 'ENOENT'})

    const asking = client(['whoami'])

    ;(await cardNumber(1)).answer(allow('hunter2'))

    const result = await asking.result()

    expect(result.code).toBe(1)
    expect(result.stderr).toContain(
      'couldn’t start the command in its folder (ENOENT)'
    )
    expect(result.stderr).not.toContain('no sudo')
    expect(cards).toHaveLength(1)
  })

  it('fails a command it can’t place in a Reply, with no card', async () => {
    const result = await client(['whoami'], base).result()

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('could not tell which conversation')
    expect(cards).toEqual([])
  })

  it('takes the card away, and its ask’s folder, when the command that asked is gone', async () => {
    const asking = client(['whoami'])
    const card = await cardNumber(1)

    asking.child.kill('SIGKILL')

    await expect.poll(() => card.request.gone?.aborted).toBe(true)
    await expect.poll(() => fs.readdirSync(asks)).toEqual([])
    expect(runs).toEqual([])
  })

  it('fails a waiting command when the app stops', async () => {
    const asking = client(['whoami'])

    await cardNumber(1)
    admin.stop()

    const result = await asking.result()

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('closed before the command finished')
  })

  it('prints how to call it, and asks nothing, with no command', async () => {
    const result = await client([]).result()

    expect(result.code).toBe(2)
    expect(result.stderr).toContain('usage: uz-admin')
    expect(fs.readdirSync(asks)).toEqual([])
  })

  it('says the app isn’t running when the asks folder is gone', async () => {
    admin.stop()
    fs.rmSync(asks, {recursive: true})

    const result = await client(['whoami']).result()

    expect(result.code).toBe(1)
    expect(result.stderr).toContain("isn't running")
  })
})
