import type {AdminAskRequest, AdminAskResult} from '#modules/admin-asks/main'
import type {AdminRun, AdminRunResult} from './as-admin'

import {fromAny} from '@total-typescript/shoehorn'
import {spawn} from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'

import {unixClientFile, writeUnixClient} from './client'
import {createUnixAdmin} from './unix'

const CANT_REACH =
  "uz-admin: can't reach Unimatrix Zero, so it can't ask for admin rights. Tell the user to quit and reopen the app.\n"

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
let watchers: fs.FSWatcher[]
let heard: Set<fs.FSWatcher>
let deaf: boolean
let recorded: unknown[]
let time: number

function allow(password: string): AdminAskResult {
  return {allowed: true, password}
}

function client(args: string[], cwd = tree, programs?: string) {
  const child = spawn('/bin/sh', [unixClientFile(base), ...args], {
    cwd,
    env: {
      PATH: [programs, process.env.PATH].filter(Boolean).join(':'),
      PWD: cwd,
    },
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

function watchFails() {
  const watcher = watchers.at(-1)

  if (!watcher) throw new Error('nothing is watching')

  // A watcher Node reports an error on is closed already.
  watcher.close()
  watcher.emit('error', new Error('the watch failed'))
}

function cantWatch() {
  vi.mocked(fs.watch).mockImplementation(() => {
    throw new Error('EMFILE')
  })
}

async function stopWatching() {
  const watcher = watchers.at(-1)

  await expect.poll(() => watcher && heard.has(watcher)).toBe(true)
  watcher?.close()
}

/** Stands in for the `sleep` between the client's looks at its ask. */
function sleepRuns(script: string) {
  const programs = path.join(base, 'programs')

  fs.mkdirSync(programs)
  fs.writeFileSync(path.join(programs, 'sleep'), `#!/bin/sh\n${script}\n`, {
    mode: 0o755,
  })

  return programs
}

async function askNobodySees(args: string[]) {
  await stopWatching()

  const asking = client(args)

  await expect
    .poll(() => fs.readdirSync(asks).some(name => name.startsWith('ask.')))
    .toBe(true)

  return asking
}

beforeEach(() => {
  base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'uz-unix-')))
  asks = path.join(base, 'asks')
  tree = path.join(base, 'tree')
  fs.mkdirSync(tree)
  cards = []
  runs = []
  ran = () => ({started: true, exit: 0})
  watchers = []
  heard = new Set()
  deaf = false
  recorded = []
  time = 0

  const watch = fs.watch.bind(fs)

  vi.spyOn(fs, 'watch').mockImplementation(
    fromAny((folder: string, listener: () => void) => {
      const watcher = watch(folder, () => {
        if (deaf) return

        heard.add(watcher)
        listener()
      })

      watchers.push(watcher)

      return watcher
    })
  )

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
    now: () => time,
    recordError: error => {
      recorded.push(error)
    },
  })

  admin.start()
  writeUnixClient(base, asks)
})

afterEach(() => {
  admin.stop()
  vi.restoreAllMocks()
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

  it.each([
    '[sudo] password for sam: sam is not in the sudoers file.',
    "[sudo] password for sam: Sorry, user sam is not allowed to execute '/bin/sh' as root on mac.",
    "sudo: I'm sorry sam. I'm afraid I can't do that",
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

  it('leaves the file an ask’s `taken` links to as it was, and raises no card', async () => {
    const linked = path.join(base, 'linked')

    fs.writeFileSync(linked, 'keep')

    const asking = spawn('/bin/sh', [
      '-c',
      `cd "$(mktemp -d "$1/new.XXXXXXXX")" &&
        mkfifo out err exit &&
        printf '%s\\0' "$2" whoami >command &&
        ln -s "$3" taken &&
        exec 3<>out 4<>err 5<>exit &&
        mv "$PWD" "$1/ask.linked" &&
        while [ -d "$1/ask.linked" ]; do sleep 0.1; done`,
      'sh',
      asks,
      tree,
      linked,
    ])

    onTestFinished(() => {
      asking.kill()
    })

    await expect
      .poll(() => cards.length > 0 || asking.exitCode !== null)
      .toBe(true)
    expect(fs.readFileSync(linked, 'utf8')).toBe('keep')
    expect(cards).toEqual([])
  })

  describe('when the watch on the asks folder fails', () => {
    it('watches again, so a later command gets its card, and records the error', async () => {
      watchFails()

      const asking = client(['whoami'])

      ;(await cardNumber(1)).answer({allowed: false})
      await asking.result()
      expect(recorded).toEqual([new Error('the watch failed')])
    })

    it('leaves the file a `poke` link points to as it was', () => {
      const linked = path.join(base, 'linked')

      fs.writeFileSync(linked, 'keep')
      fs.symlinkSync(linked, path.join(asks, 'poke'))
      watchFails()

      expect(fs.readFileSync(linked, 'utf8')).toBe('keep')
    })

    it('raises the card of an ask that arrived while nothing was watching', async () => {
      const asking = await askNobodySees(['whoami'])

      watchFails()
      ;(await cardNumber(1)).answer({allowed: false})
      expect(await asking.result()).toMatchObject({
        stderr: 'uz-admin: the user said no on the card.\n',
      })
    })

    it('sees a deleted asks folder and a new ask before a new watch reports anything', async () => {
      deaf = true
      watchFails()
      fs.rmSync(asks, {recursive: true})
      await expect.poll(() => fs.existsSync(asks)).toBe(true)

      const asking = client(['whoami'])

      ;(await cardNumber(1)).answer({allowed: false})
      await asking.result()
    })

    it('makes a deleted asks folder again, so a later command gets its card', async () => {
      await expect.poll(() => heard.size).toBe(1)
      fs.rmSync(asks, {recursive: true})
      await expect.poll(() => fs.existsSync(asks)).toBe(true)
      expect(fs.statSync(asks).mode.toString(8).slice(-3)).toBe('700')

      const asking = client(['whoami'])

      ;(await cardNumber(1)).answer({allowed: false})
      await asking.result()
    })

    it.each([
      ['watches again', () => {}],
      ['can’t watch again', cantWatch],
    ])(
      'hands a command whose card is up its result when the app %s',
      async (_name, before) => {
        ran = ({stdout}) => {
          stdout.write('root\n')

          return {started: true, exit: 3}
        }

        const asking = client(['whoami'])
        const card = await cardNumber(1)

        before()
        watchFails()
        card.answer(allow('hunter2'))

        expect(await asking.result()).toEqual({
          code: 3,
          stdout: 'root\n',
          stderr: '',
        })
        expect(cards).toHaveLength(1)
      }
    )

    it('fails a waiting command and later ones when it can’t watch again', async () => {
      const failed = {code: 1, stdout: '', stderr: CANT_REACH}
      const waiting = await askNobodySees(['whoami'])

      cantWatch()
      watchFails()

      expect(await waiting.result()).toEqual(failed)
      expect(fs.existsSync(asks)).toBe(false)
      expect(await client(['whoami']).result()).toEqual(failed)
      expect(cards).toEqual([])
      expect(recorded).toEqual([
        new Error('the watch failed'),
        new Error('EMFILE'),
      ])
    })

    it('fails a waiting command, with no card, when others can open the folder now at the asks path', async () => {
      await stopWatching()
      fs.rmSync(asks, {recursive: true})
      fs.mkdirSync(asks)
      fs.chmodSync(asks, 0o777)

      const waiting = await askNobodySees(['whoami'])

      watchFails()

      expect(await waiting.result()).toEqual({
        code: 1,
        stdout: '',
        stderr: CANT_REACH,
      })
      expect(cards).toEqual([])
    })

    it('fails a waiting command, with no card, when another user owns the folder now at the asks path', async () => {
      const waiting = await askNobodySees(['whoami'])
      const another = fs.statSync(asks).uid + 1

      vi.spyOn(process, 'getuid').mockReturnValue(another)
      watchFails()

      expect(await waiting.result()).toEqual({
        code: 1,
        stdout: '',
        stderr: CANT_REACH,
      })
      expect(cards).toEqual([])
    })

    it('fails a command whose ask was deleted before the app took it', async () => {
      const looks = path.join(base, 'looks')
      const programs = sleepRuns(`echo >>'${looks}'; rm -rf '${asks}'`)

      await stopWatching()

      expect(await client(['whoami'], tree, programs).result()).toEqual({
        code: 1,
        stdout: '',
        stderr: CANT_REACH,
      })
      expect(fs.readFileSync(looks, 'utf8')).toBe('\n')
    })

    it('fails a command the app never takes, though its ask is there', async () => {
      const programs = sleepRuns('exit 0')

      await stopWatching()

      expect(await client(['whoami'], tree, programs).result()).toEqual({
        code: 1,
        stdout: '',
        stderr: CANT_REACH,
      })
    })

    it('stops trying when the watch keeps failing', async () => {
      for (let fails = 0; fails < 4; fails++) watchFails()

      expect(await client(['whoami']).result()).toMatchObject({
        code: 1,
        stderr: CANT_REACH,
      })
      expect(watchers).toHaveLength(4)
    })

    it('keeps trying when the failures are far apart', async () => {
      for (let fails = 0; fails < 6; fails++) {
        watchFails()
        time += 60_000
      }

      const asking = client(['whoami'])

      ;(await cardNumber(1)).answer({allowed: false})
      expect(await asking.result()).toMatchObject({
        stderr: 'uz-admin: the user said no on the card.\n',
      })
    })
  })
})
