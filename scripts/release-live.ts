/**
 * The live tests of a release (ADR 0016, step 3): the exact `.asar` runs in a
 * test-key app on the live tests' own sign-ins, and each Provider answers.
 */
import {ProviderIdSchema} from '@uz/contract/providers'
import fs from 'node:fs'
import path from 'node:path'
import {parseArgs} from 'node:util'
import {chromium} from 'playwright'

import {infoIn, migrationsIn} from '../shell/scripts/bundle'
import {readLaunches} from '../shell/src/modules/launches/main'
import {liveTestsUserData} from './dev-data'
import {closeLeftoverApp, fail, openApp, quitApp} from './release-live-app.ts'
import {resetDatabase, saveDatabase} from './release-live-data.ts'
import {connectAll, requireReply, waitFor} from './release-live-providers.ts'

const ROOT = path.resolve(import.meta.dirname, '..')

// electron-builder leaves x64, its default, out of the folder's name.
const MAC_FOLDER = process.arch === 'x64' ? 'mac' : `mac-${process.arch}`

const APP = {
  darwin: `${MAC_FOLDER}/Unimatrix Zero.app/Contents/MacOS/Unimatrix Zero`,
  linux: 'linux-unpacked/unimatrix-zero',
}

const {values} = parseArgs({options: {bundle: {type: 'string'}}})

// Left to the default, a signal skips the `exit` handler that closes the app.
process.on('SIGINT', () => process.exit(130))

process.on('SIGTERM', () => process.exit(143))

if (values.bundle === undefined) fail('give --bundle.')

if (process.platform === 'win32') fail('releases are made on a Mac.')

const bundle = path.resolve(values.bundle)
const {version} = infoIn(bundle)
const migrations = migrationsIn(bundle)

if (migrations.length === 0) fail(`found no migrations in ${version}.`)

const userData = liveTestsUserData()

await closeLeftoverApp(userData)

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

const bundles = path.join(userData, 'bundles')

// Again: another checkout's run may have started while this one packaged.
await closeLeftoverApp(userData)

// A record left by an earlier run would let the loader pick another bundle.
fs.rmSync(bundles, {recursive: true, force: true})

if (resetDatabase(userData, migrations) === 'newer') {
  console.log(
    `The saved sign-ins are from a newer version than ${version}, which can’t open them, so both Providers have to be connected again.`
  )
}

const url = await openApp(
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

function windowClosed() {
  fail('the app window closed before the tests were done.')
}

page.on('close', windowClosed)

await waitFor(`${version} to be marked good`, async () =>
  readLaunches(bundles)?.good === version ? true : null
)

function save() {
  saveDatabase(userData)
}

await connectAll(page, save)

for (const provider of ProviderIdSchema.options)
  await requireReply(page, provider, save)

page.off('close', windowClosed)

await browser.close()

await quitApp()

fs.rmSync(bundles, {recursive: true, force: true})

console.log(`Each Provider answered in ${version}.`)

process.exit(0)
