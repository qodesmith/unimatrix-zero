import type {AfterPackContext, Configuration} from 'electron-builder'

import {Arch, build, Platform} from 'electron-builder'
import {spawnSync} from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import {parseArgs} from 'node:util'

import runtime from '../../electron-runtime.json' with {type: 'json'}
import shell from '../package.json' with {type: 'json'}
import {
  BUILT_IN_BUNDLE,
  BUNDLE_INFO,
  MANIFEST_FILE,
} from '../src/modules/bundle-files/main'
import {
  buildBundle,
  infoIn,
  manifestFor,
  signBundle,
  TEST_PRIVATE_KEY,
  writeManifest,
} from './bundle'
import {flipAllFuses} from './fuses'

const ROOT = path.resolve(import.meta.dirname, '../..')
const SHELL = path.resolve(import.meta.dirname, '..')

const PRODUCT_NAME = 'Unimatrix Zero'

/** Fixed for good (ADR 0012). */
const APP_ID = 'com.qodesmith.unimatrixzero'
const LINUX_BINARY = 'unimatrix-zero'

const GENERATION = Number(shell.version.split('.')[0])

const {values} = parseArgs({
  options: {
    test: {type: 'boolean', default: false},
    os: {type: 'string', default: process.platform},
    arch: {type: 'string', default: process.arch},
    version: {type: 'string', default: '0.0.0-dev'},
    dir: {type: 'boolean', default: false},
    bundle: {type: 'string'},
    'built-in': {type: 'string'},
    all: {type: 'boolean', default: false},
  },
})

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

function run(command: string, args: string[], cwd: string) {
  const result = spawnSync(command, args, {cwd, stdio: 'inherit'})

  if (result.status !== 0) fail(`${command} ${args.join(' ')} failed in ${cwd}`)
}

const PLATFORMS = {
  darwin: Platform.MAC,
  win32: Platform.WINDOWS,
  linux: Platform.LINUX,
}

const ARCHES = {x64: Arch.x64, arm64: Arch.arm64, universal: Arch.universal}
const TARGETS = {darwin: 'dmg', win32: 'nsis', linux: 'AppImage'}

function isKey<T extends object>(
  table: T,
  key: string
): key is Extract<keyof T, string> {
  return Object.hasOwn(table, key)
}

const {os, arch} = values

if (!isKey(PLATFORMS, os)) fail(`--os is darwin, win32 or linux, not ${os}.`)

if (!isKey(ARCHES, arch))
  fail(`--arch is x64, arm64 or universal, not ${arch}.`)

/** Everything a shell release ships (ADR 0006). */
const SHIPPED = new Map([
  ...Platform.MAC.createTarget('dmg', Arch.arm64, Arch.x64, Arch.universal),
  ...Platform.WINDOWS.createTarget('nsis', Arch.x64),
  ...Platform.LINUX.createTarget('AppImage', Arch.x64),
])

const targets = values.all
  ? SHIPPED
  : PLATFORMS[os].createTarget(values.dir ? 'dir' : TARGETS[os], ARCHES[arch])

const out = path.join(SHELL, 'out', values.test ? 'test' : 'release')
const builtIn = path.join(out, 'bundle')

if (values.bundle !== undefined && values['built-in'] !== undefined) {
  fail('Give --bundle or --built-in, not both.')
}

run(
  process.execPath,
  ['x', 'vite', 'build', '--mode', values.test ? 'test' : 'production'],
  SHELL
)

fs.rmSync(builtIn, {recursive: true, force: true})

fs.mkdirSync(builtIn, {recursive: true})

if (values['built-in'] === undefined) {
  await embedWithTestKey(values.bundle)
} else {
  fs.cpSync(path.resolve(values['built-in']), builtIn, {recursive: true})
}

async function embedWithTestKey(prebuilt: string | undefined) {
  const file = path.join(builtIn, BUILT_IN_BUNDLE)

  if (prebuilt === undefined) await buildBundle(values.version, file)
  else fs.copyFileSync(path.resolve(prebuilt), file)

  const info = infoIn(file)
  const testKey = fs.readFileSync(TEST_PRIVATE_KEY, 'utf8')

  fs.writeFileSync(path.join(builtIn, BUNDLE_INFO), `${JSON.stringify(info)}\n`)

  writeManifest(
    path.join(builtIn, MANIFEST_FILE),
    manifestFor({
      info,
      file,
      signature: signBundle(file, testKey),
      sequence: 1,
      expires: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      generation: GENERATION,
    }),
    testKey
  )
}

function windowsPrograms() {
  return ['git-exe', 'admin-exe'].map(program => {
    const from = path.join(SHELL, program, 'dist')

    if (!fs.existsSync(from)) {
      fail(
        `Build ${program} first: bun run --filter @uz/shell build:${program}`
      )
    }

    return {from, to: program}
  })
}

async function afterPack({
  appOutDir,
  electronPlatformName,
  packager,
}: AfterPackContext) {
  const name = packager.appInfo.productFilename

  const electron = {
    darwin: path.join(appOutDir, `${name}.app`),
    win32: path.join(appOutDir, `${name}.exe`),
    linux: path.join(appOutDir, LINUX_BINARY),
  }[electronPlatformName]

  if (!electron) fail(`No fuses for ${electronPlatformName}.`)

  await flipAllFuses(electron)
}

const config: Configuration = {
  appId: APP_ID,
  productName: PRODUCT_NAME,
  electronVersion: runtime.electron,
  directories: {app: SHELL, output: out},
  extraMetadata: {name: LINUX_BINARY, main: 'dist/index.cjs'},
  files: ['package.json', 'dist/**/*', '!dist/**/*.map'],
  asar: true,
  extraResources: [{from: builtIn, to: 'bundle'}],
  // No version: the download page and `install.sh` link one name (ADR 0007).
  artifactName: `${LINUX_BINARY}-\${os}-\${arch}.\${ext}`,
  afterPack,
  fileAssociations: [
    {
      ext: 'uzarchive',
      name: 'Unimatrix Zero Archive',
      role: 'Editor',
      rank: 'Owner',
      mimeType: 'application/x-unimatrix-zero-archive',
    },
  ],
  mac: {
    // Ad-hoc (ADR 0006): with the hardened runtime on, an ad-hoc signature
    // can't load Electron's own frameworks.
    identity: '-',
    hardenedRuntime: false,
    category: 'public.app-category.productivity',
  },
  ...(targets.has(Platform.WINDOWS) && {
    win: {extraResources: windowsPrograms()},
  }),
  nsis: {oneClick: true, perMachine: false},
  linux: {executableName: LINUX_BINARY, category: 'Utility'},
  // NSIS 1.2.1 builds the Windows installer on a Mac without Wine (ADR 0016).
  toolsets: {appimage: '1.0.3', nsis: '1.2.1'},
}

const options = {
  projectDir: SHELL,
  targets,
  config,
  // Left out, electron-builder uploads when the script running it is `release`.
  publish: 'never',
}

await build(options)

console.log(`Packaged into ${path.relative(ROOT, out)}`)
