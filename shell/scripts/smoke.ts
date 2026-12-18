import {BundleInfoSchema} from '@uz/contract/manifest'
import {spawn, spawnSync} from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {parseArgs} from 'node:util'
import {z} from 'zod'

import {BUNDLE_INFO} from '../src/modules/bundle-files/main'

/**
 * Runs a packaged installer's app, as a user gets it, and checks the loader:
 * a test build opens, migrates, renders and marks its bundle good; a release
 * build refuses the same bundle, signed with the test key (ADR 0016).
 */
const {values} = parseArgs({
  options: {release: {type: 'boolean', default: false}},
})

const SHELL = path.resolve(import.meta.dirname, '..')
const out = path.join(SHELL, 'out', values.release ? 'release' : 'test')

const PRODUCT_NAME = 'Unimatrix Zero'
const WAIT_MS = 120_000

function fail(message: string): never {
  console.error(`Smoke failed: ${message}`)
  process.exit(1)
}

function only(folder: string, ending: string) {
  const found = fs.readdirSync(folder).filter(name => name.endsWith(ending))

  if (found.length !== 1)
    fail(`expected one *${ending} in ${folder}, found ${found.length}`)

  return path.join(folder, found[0] ?? '')
}

function run(command: string, args: string[]) {
  const result = spawnSync(command, args, {stdio: 'inherit'})

  if (result.status !== 0)
    fail(`${command} ${args.join(' ')} exited ${result.status}`)
}

/** Installs or mounts the installer, and returns the app's executable. */
function installed(): string {
  if (process.platform === 'darwin') {
    const volume = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-dmg-'))
    run('hdiutil', [
      'attach',
      '-nobrowse',
      '-readonly',
      '-mountpoint',
      volume,
      only(out, '.dmg'),
    ])
    process.on('exit', () => spawnSync('hdiutil', ['detach', volume, '-force']))

    return path.join(
      volume,
      `${PRODUCT_NAME}.app`,
      'Contents',
      'MacOS',
      PRODUCT_NAME
    )
  }

  if (process.platform === 'win32') {
    run(only(out, '.exe'), ['/S'])
    const programs = path.join(process.env.LOCALAPPDATA ?? '', 'Programs')

    const exe = fs
      .readdirSync(programs)
      .map(folder => path.join(programs, folder, `${PRODUCT_NAME}.exe`))
      .find(file => fs.existsSync(file))

    return exe ?? fail(`no ${PRODUCT_NAME}.exe under ${programs}`)
  }

  const appImage = only(out, '.AppImage')
  fs.chmodSync(appImage, 0o755)

  return appImage
}

/** Where a release build keeps its data: fixed, so only CI may clear it. */
function releaseUserData() {
  const home = os.homedir()

  if (process.platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', 'unimatrix-zero')
  }

  if (process.platform === 'win32') {
    return path.join(process.env.APPDATA ?? '', 'unimatrix-zero')
  }

  return path.join(
    process.env.XDG_CONFIG_HOME ?? path.join(home, '.config'),
    'unimatrix-zero'
  )
}

const GoodSchema = z.object({good: z.string().nullable()})

/** The bundle the loader's record says is good, once it says one is. */
function goodBundle(file: string) {
  try {
    return GoodSchema.parse(JSON.parse(fs.readFileSync(file, 'utf8'))).good
  } catch {
    return null
  }
}

async function waitFor<T>(what: string, check: () => T | null): Promise<T> {
  const until = Date.now() + WAIT_MS

  while (Date.now() < until) {
    const found = check()

    if (found !== null) return found

    await new Promise(resolve => {
      setTimeout(resolve, 500)
    })
  }

  return fail(`timed out waiting for ${what}`)
}

const userData = values.release
  ? releaseUserData()
  : fs.mkdtempSync(path.join(os.tmpdir(), 'uz-smoke-'))

if (values.release && !process.env.CI) {
  fail(`a release build uses ${userData}, which only CI may clear`)
}

fs.rmSync(userData, {recursive: true, force: true})

const executable = installed()
const bundles = path.join(userData, 'bundles')

const app = spawn(executable, [], {
  env: {...process.env, ...(!values.release && {UZ_TEST_USER_DATA: userData})},
  stdio: ['ignore', 'inherit', 'inherit'],
  detached: process.platform !== 'win32',
})

function stop() {
  if (app.exitCode !== null || app.pid === undefined) return

  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(app.pid), '/t', '/f'])

    return
  }

  try {
    // The AppImage's runtime starts the app as its child.
    process.kill(-app.pid, 'SIGKILL')
  } catch {
    app.kill('SIGKILL')
  }
}

process.on('exit', stop)

const launches = path.join(bundles, 'launches.json')

if (values.release) {
  await waitFor('the loader to decide', () =>
    fs.existsSync(launches) ? true : null
  )
  const ran = fs.readdirSync(bundles).filter(name => name.endsWith('.asar'))

  if (ran.length > 0 || fs.existsSync(path.join(userData, 'data'))) {
    fail(
      `a release shell took a bundle signed with the test key: ${ran.join(', ')}`
    )
  }

  console.log('A release shell refused the test-key bundle.')
} else {
  const {version} = BundleInfoSchema.parse(
    JSON.parse(fs.readFileSync(path.join(out, 'bundle', BUNDLE_INFO), 'utf8'))
  )

  await waitFor(`${version} to be marked good`, () =>
    goodBundle(launches) === version ? true : null
  )

  if (!fs.existsSync(path.join(userData, 'data', 'unimatrix.sqlite'))) {
    fail('the database was never created')
  }

  console.log(
    `The test build opened, migrated, rendered and marked ${version} good.`
  )
}

stop()

process.exit(0)
