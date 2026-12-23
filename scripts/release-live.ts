/**
 * The live tests of a release (ADR 0016, step 3): the exact `.asar` runs in a
 * test-key app on this checkout's own sign-ins, and each Provider answers.
 */
import type {ChildProcess} from 'node:child_process'
import type {Page} from 'playwright'

import {TreeCreateCommand, TreeTurnsResult} from '@uz/contract/commands'
import {SnapshotEvent} from '@uz/contract/events'
import {PROVIDER_NAMES, ProviderIdSchema} from '@uz/contract/providers'
import {TreeSchema} from '@uz/contract/trees'
import {spawn} from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import {parseArgs} from 'node:util'
import {chromium} from 'playwright'
import {z} from 'zod'

import {infoIn} from '../shell/scripts/bundle'
import {devUserData} from './dev-data'

const ROOT = path.resolve(import.meta.dirname, '..')
const WAIT_MS = 120_000
const WORD = 'HERON'

const APP = {
  darwin: `mac-${process.arch}/Unimatrix Zero.app/Contents/MacOS/Unimatrix Zero`,
  linux: 'linux-unpacked/unimatrix-zero',
}

const {values} = parseArgs({options: {bundle: {type: 'string'}}})

let app: ChildProcess | null = null

process.on('exit', () => app?.kill('SIGKILL'))

function fail(message: string): never {
  console.error(`Live tests failed: ${message}`)
  process.exit(1)
}

async function waitFor<T>(what: string, check: () => Promise<T | null>) {
  const until = Date.now() + WAIT_MS

  while (Date.now() < until) {
    const found = await check()

    if (found !== null) return found

    await Bun.sleep(500)
  }

  return fail(`timed out waiting for ${what}`)
}

async function open(executable: string, userData: string) {
  const child = spawn(executable, ['--remote-debugging-port=0'], {
    env: {...process.env, UZ_TEST_USER_DATA: userData},
    stdio: ['ignore', 'inherit', 'pipe'],
  })

  app = child

  return new Promise<string>(resolve => {
    let seen = ''

    child.stderr.setEncoding('utf8').on('data', (text: string) => {
      seen += text
      const url = /DevTools listening on (ws:\S+)/.exec(seen)?.[1]

      if (url !== undefined) resolve(url)
    })

    child.on('exit', () => {
      fail(
        `the app quit before it opened. Quit \`bun run dev\` in this checkout if it's running.\n${seen}`
      )
    })
  })
}

/** Asked to quit, so the app closes its database and its vendor programs. */
async function quit() {
  const child = app

  if (!child) return

  child.removeAllListeners('exit')
  const gone = new Promise(resolve => {
    child.once('exit', resolve)
  })
  child.kill('SIGTERM')
  await Promise.race([gone, Bun.sleep(10_000)])
}

const OutcomeSchema = z.object({ok: z.literal(true), value: z.unknown()})

async function send<T>(
  page: Page,
  command: Record<string, unknown>,
  result: z.ZodType<T>
) {
  const outcome = OutcomeSchema.safeParse(
    await page.evaluate(`window.uz.send(${JSON.stringify(command)})`)
  )

  if (!outcome.success) fail(`the app refused ${String(command.type)}`)

  return result.parse(outcome.data.value)
}

async function snapshotOf(page: Page) {
  return SnapshotEvent.parse(
    await page.evaluate(`new Promise(resolve => {
      const stop = window.uz.subscribe(event => {
        if (event.type !== 'SNAPSHOT') return
        resolve(event)
        setTimeout(() => stop())
      })
    })`)
  )
}

async function answers(page: Page, provider: z.infer<typeof ProviderIdSchema>) {
  const name = PROVIDER_NAMES[provider]

  const model = await waitFor(`${name} to be ready`, async () => {
    const {providers, models} = await snapshotOf(page)
    const status = providers.find(found => found.provider === provider)?.status

    if (status === 'not-connected' || status === 'signed-out') {
      fail(
        `${name} isn't signed in here. Run \`bun run dev\`, connect Claude and ChatGPT, quit, then try again.`
      )
    }

    if (status !== 'ready') return null

    return (
      models[provider].find(found => found.isDefault) ??
      models[provider][0] ??
      null
    )
  })

  const tree = await send(
    page,
    TreeCreateCommand.parse({type: 'tree.create'}),
    TreeSchema
  )

  await send(
    page,
    {
      type: 'prompt.send',
      treeId: tree.id,
      parentReplyId: null,
      text: `Reply with only the word ${WORD}.`,
      model: {provider, model: model.id},
    },
    z.unknown()
  )

  const reply = await waitFor(`${name}'s Reply`, async () => {
    const {replies} = await send(
      page,
      {type: 'tree.turns', treeId: tree.id},
      TreeTurnsResult
    )

    return replies.find(found => found.status !== 'streaming') ?? null
  })

  const said = JSON.stringify(reply.content)

  await send(page, {type: 'trees.delete', treeIds: [tree.id]}, z.unknown())

  if (reply.status !== 'complete' || !said.includes(WORD)) {
    fail(
      `${name}'s Reply is ${reply.status}: ${said} ${JSON.stringify(reply.failure)}`
    )
  }

  console.log(`${name} answered.`)
}

const LaunchesSchema = z.object({good: z.string().nullable()})

if (values.bundle === undefined) fail('give --bundle.')

if (process.platform === 'win32') fail('releases are made on a Mac.')

const bundle = path.resolve(values.bundle)
const {version} = infoIn(bundle)

const packaged = Bun.spawnSync(
  [
    process.execPath,
    'shell/scripts/package.ts',
    '--test',
    '--dir',
    '--bundle',
    bundle,
  ],
  {cwd: ROOT, stdio: ['ignore', 'inherit', 'inherit']}
)

if (!packaged.success) fail('the test app didn’t package.')

const userData = devUserData(ROOT)
const bundles = path.join(userData, 'bundles')

// A record left by an earlier run would let the loader pick another bundle.
fs.rmSync(bundles, {recursive: true, force: true})

const url = await open(
  path.join(
    ROOT,
    'shell/out/test',
    process.platform === 'darwin' ? APP.darwin : APP.linux
  ),
  userData
)

const browser = await chromium.connectOverCDP(url)

const page = await waitFor(
  'the window',
  async () =>
    browser
      .contexts()
      .flatMap(context => context.pages())
      .find(found => found.url().startsWith('app://unimatrix-zero')) ?? null
)

await waitFor(`${version} to be marked good`, async () => {
  try {
    const {good} = LaunchesSchema.parse(
      await Bun.file(path.join(bundles, 'launches.json')).json()
    )

    return good === version ? true : null
  } catch {
    return null
  }
})

for (const provider of ProviderIdSchema.options) await answers(page, provider)

await browser.close()

await quit()

fs.rmSync(bundles, {recursive: true, force: true})

console.log(`Each Provider answered in ${version}.`)

process.exit(0)
