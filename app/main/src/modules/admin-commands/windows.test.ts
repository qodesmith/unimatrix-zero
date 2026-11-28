import type {AdminAskRequest, AdminAskResult} from '#modules/admin-asks/main'

import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, expect, it} from 'vitest'

import {shownCommand} from './shared'
import {createWindowsAdmin} from './windows'

const REPLY = {treeId: 'tree', replyId: 'reply'}
const ALLOW: AdminAskResult = {allowed: true, password: null}

interface Card {
  request: AdminAskRequest
  answer: (result: AdminAskResult) => void
}

let pipe: string
let cards: Card[]
let elevated: string[]
let uac: 'yes' | 'no' | 'never-starts'
let placed: string[]

/** One per allowed command: called, it ends the wait for its elevated helper. */
let givingUp: (() => void)[]
let admin: ReturnType<typeof createWindowsAdmin>

/** A socket file stands in for the named pipe, which only Windows has. */
function pipeName() {
  return process.platform === 'win32'
    ? String.raw`\\.\pipe\uz-admin-test-${process.pid}-${Date.now()}`
    : path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'uz-pipe-')), 'pipe')
}

async function connect(first: Record<string, string | string[]>) {
  const socket = net.connect(pipe)

  socket.write(`${JSON.stringify(first)}\n`)

  return socket
}

async function linesOf(socket: net.Socket) {
  let text = ''

  for await (const chunk of socket) text += String(chunk)

  return text
    .split('\n')
    .filter(line => line !== '')
    .map(line => JSON.parse(line) as unknown)
}

/** Stands in for the elevated helper: says what it was told to run, then exits 0. */
async function runElevated(nonce: string) {
  const runner = await connect({role: 'run', nonce})

  runner.once('data', told => {
    runner.end(
      `${JSON.stringify({out: String(told).trim()})}\n${JSON.stringify({exit: 0})}\n`
    )
  })
}

beforeEach(async () => {
  pipe = pipeName()
  cards = []
  elevated = []
  placed = []
  givingUp = []
  uac = 'yes'

  admin = createWindowsAdmin({
    pipe,
    ask: async request =>
      new Promise(resolve => {
        cards.push({request, answer: resolve})
        request.gone?.addEventListener('abort', () => {
          resolve({allowed: false})
        })
      }),
    replyAt: folder => {
      placed.push(folder)

      return folder === 'nowhere' ? null : REPLY
    },
    elevate: async nonce => {
      elevated.push(nonce)

      if (uac === 'yes') void runElevated(nonce)

      return uac !== 'no'
    },
    newNonce: () => `nonce-${elevated.length + 1}`,
    wait: async () =>
      new Promise(resolve => {
        givingUp.push(resolve)
      }),
  })

  await admin.start()
})

afterEach(() => {
  admin.stop()
})

const ASK = {role: 'ask', cwd: String.raw`C:\tree`, args: ['net', 'session']}

async function giveUpOnHelper(count: number) {
  await expect.poll(() => givingUp).toHaveLength(count)
  givingUp[count - 1]?.()
}

async function cardNumber(count: number) {
  await expect.poll(() => cards).toHaveLength(count)

  return cards[count - 1]
}

it('shows the card first, and brings up UAC only after Allow', async () => {
  const asker = await connect(ASK)
  const card = await cardNumber(1)

  expect(card?.request).toMatchObject({
    ...REPLY,
    command: 'net session',
    asksPassword: false,
  })
  expect(elevated).toEqual([])

  card?.answer(ALLOW)

  await linesOf(asker)
  expect(elevated).toEqual(['nonce-1'])
})

it('hands the allowed command and its folder to the elevated helper, and its output and exit code back to the command that asked', async () => {
  const asker = await connect(ASK)

  ;(await cardNumber(1))?.answer(ALLOW)

  await expect(linesOf(asker)).resolves.toEqual([
    {out: JSON.stringify({args: ASK.args, cwd: ASK.cwd})},
    {exit: 0},
  ])
})

it('fails the command on Deny, with no UAC prompt', async () => {
  const asker = await connect(ASK)

  ;(await cardNumber(1))?.answer({allowed: false})

  await expect(linesOf(asker)).resolves.toEqual([
    {exit: 1, message: expect.stringContaining('said no on the card')},
  ])
  expect(elevated).toEqual([])
})

it('fails the command when the user says No to UAC', async () => {
  uac = 'no'

  const asker = await connect(ASK)

  ;(await cardNumber(1))?.answer(ALLOW)

  await expect(linesOf(asker)).resolves.toEqual([
    {exit: 1, message: expect.stringContaining('did not give admin rights')},
  ])
})

it('fails the command when the elevated helper never calls back', async () => {
  uac = 'never-starts'

  const asker = await connect(ASK)

  ;(await cardNumber(1))?.answer(ALLOW)
  await giveUpOnHelper(1)

  await expect(linesOf(asker)).resolves.toEqual([
    {exit: 1, message: expect.stringContaining('never started')},
  ])
})

it('tells a helper with a nonce the app never gave nothing', async () => {
  const stranger = await connect({role: 'run', nonce: 'a-guess'})

  await expect(linesOf(stranger)).resolves.toEqual([])
})

it('shows the second card only once the first card’s UAC prompt is answered, so no two prompts are up at once', async () => {
  uac = 'never-starts'

  const first = await connect(ASK)
  const second = await connect({...ASK, args: ['whoami']})
  const card = await cardNumber(1)

  // Both asks have arrived, so without the queue both cards would be up.
  await expect.poll(() => placed).toHaveLength(2)
  expect(cards).toHaveLength(1)

  card?.answer(ALLOW)
  await giveUpOnHelper(1)
  await linesOf(first)

  expect((await cardNumber(2))?.request.command).toBe('whoami')
  second.destroy()
})

it('takes the card away once the command that asked is gone', async () => {
  const asker = await connect(ASK)
  const card = await cardNumber(1)

  asker.destroy()

  await expect.poll(() => card?.request.gone?.aborted).toBe(true)
  expect(elevated).toEqual([])
})

it('fails a command the app can’t place in a Reply, with no card', async () => {
  const asker = await connect({...ASK, cwd: 'nowhere'})

  await expect(linesOf(asker)).resolves.toEqual([
    {exit: 1, message: expect.stringContaining('could not tell')},
  ])
  expect(cards).toEqual([])
})

it('names the command on the card as the AI wrote it, quoting an argument with a space', () => {
  expect(shownCommand(['net', 'user', 'Sam Smith', '/add'])).toBe(
    'net user "Sam Smith" /add'
  )
})
