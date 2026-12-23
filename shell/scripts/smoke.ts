import {BundleInfoSchema} from '@uz/contract/manifest'
import {spawn, spawnSync} from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {parseArgs} from 'node:util'
import {z} from 'zod'

import {BUNDLE_INFO, MANIFEST_FILE} from '../src/modules/bundle-files/main'
import {
  TEST_PRIVATE_KEY,
  infoIn,
  manifestFor,
  signBundle,
  writeManifest,
} from './bundle'

const {values} = parseArgs({
  options: {
    release: {type: 'boolean', default: false},
    // A shell's published installer, which must run the bundle it carries.
    installer: {type: 'string'},
    // The bundle it must refuse, once signed with the test key.
    planted: {type: 'string'},
  },
})

if ((values.installer === undefined) !== (values.planted === undefined)) {
  fail('--installer and --planted go together')
}

const real = values.release || values.installer !== undefined

const SHELL = path.resolve(import.meta.dirname, '..')
const out = path.join(SHELL, 'out', real ? 'release' : 'test')

const PRODUCT_NAME = 'Unimatrix Zero'
const WAIT_MS = 120_000
const PLANTED_SEQUENCE = 999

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

function installer(ending: string) {
  return path.resolve(values.installer ?? only(out, ending))
}

function run(command: string, args: string[]) {
  const result = spawnSync(command, args, {stdio: 'inherit'})

  if (result.status !== 0)
    fail(`${command} ${args.join(' ')} exited ${result.status}`)
}

function installed(): string {
  if (process.platform === 'darwin') {
    const volume = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-dmg-'))
    run('hdiutil', [
      'attach',
      '-nobrowse',
      '-readonly',
      '-mountpoint',
      volume,
      installer('.dmg'),
    ])
    process.on('exit', () => spawnSync('hdiutil', ['detach', volume, '-force']))

    const inside = path.join('Contents', 'MacOS', PRODUCT_NAME)
    const mounted = path.join(volume, `${PRODUCT_NAME}.app`)

    if (values.installer === undefined) return path.join(mounted, inside)

    // Run from the volume, a release app moves itself here and starts again as
    // a process this script doesn't know.
    const app = path.join('/Applications', `${PRODUCT_NAME}.app`)
    fs.rmSync(app, {recursive: true, force: true})
    run('ditto', [mounted, app])

    return path.join(app, inside)
  }

  if (process.platform === 'win32') {
    run(installer('.exe'), ['/S'])
    const programs = path.join(process.env.LOCALAPPDATA ?? '', 'Programs')

    const exe = fs
      .readdirSync(programs)
      .map(folder => path.join(programs, folder, `${PRODUCT_NAME}.exe`))
      .find(file => fs.existsSync(file))

    return exe ?? fail(`no ${PRODUCT_NAME}.exe under ${programs}`)
  }

  const appImage = installer('.AppImage')
  fs.chmodSync(appImage, 0o755)

  return appImage
}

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

const LaunchesSchema = z.object({
  good: z.string().nullable(),
  sequence: z.int(),
})

function goodBundle(file: string) {
  try {
    return LaunchesSchema.parse(JSON.parse(fs.readFileSync(file, 'utf8'))).good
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

const userData = real
  ? releaseUserData()
  : fs.mkdtempSync(path.join(os.tmpdir(), 'uz-smoke-'))

if (real && !process.env.CI) {
  fail(`a release build uses ${userData}, which only CI may clear`)
}

fs.rmSync(userData, {recursive: true, force: true})

const executable = installed()
const bundles = path.join(userData, 'bundles')

const plantedVersion =
  values.planted === undefined ? null : plant(values.planted)

function plant(bundle: string) {
  const info = infoIn(bundle)
  const file = path.join(bundles, `${info.version}.asar`)
  fs.mkdirSync(bundles, {recursive: true})
  fs.copyFileSync(bundle, file)
  const testKey = fs.readFileSync(TEST_PRIVATE_KEY, 'utf8')

  writeManifest(
    path.join(userData, MANIFEST_FILE),
    manifestFor({
      info,
      file,
      signature: signBundle(file, testKey),
      sequence: PLANTED_SEQUENCE,
      expires: new Date(Date.now() + 24 * 60 * 60 * 1000),
      generation: info.minShell,
    }),
    testKey
  )

  return info.version
}

const app = spawn(executable, [], {
  env: {...process.env, ...(!real && {UZ_TEST_USER_DATA: userData})},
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

if (plantedVersion !== null) {
  const good = await waitFor('the shell’s own bundle to be marked good', () =>
    goodBundle(launches)
  )

  if (good === plantedVersion) {
    fail('the shell ran a bundle signed with the test key')
  }

  const {sequence} = LaunchesSchema.parse(
    JSON.parse(fs.readFileSync(launches, 'utf8'))
  )

  if (sequence === PLANTED_SEQUENCE) {
    fail('the shell took a manifest signed with the test key')
  }

  console.log(`The shell ran its own ${good} and refused the test key.`)
} else if (values.release) {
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
