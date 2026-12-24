import type {BundleInfo, SignedManifest} from '@uz/contract/manifest'

import {
  createPackageWithOptions,
  extractFile,
  listPackage,
} from '@electron/asar'
import {
  BundleInfoSchema,
  ManifestSchema,
  SignedManifestSchema,
} from '@uz/contract/manifest'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {z} from 'zod'

import shell from '../package.json' with {type: 'json'}
import {BUNDLE_INFO} from '../src/modules/bundle-files/main'
import {signBytes, signManifest} from '../src/modules/signature/main'

const ROOT = path.resolve(import.meta.dirname, '../..')

/** Main's `bundle-folders` expects this layout. */
const PARTS = {
  'app/main/dist': 'main/dist',
  'app/main/drizzle': 'main/drizzle',
  'app/preload/dist': 'preload/dist',
  'app/renderer/dist': 'renderer/dist',
  'app/extractor/dist': 'extractor/dist',
  'app/provider-host/dist': 'provider-host/dist',
}

export const TEST_PRIVATE_KEY = path.join(
  import.meta.dirname,
  '../test-key/private.pem'
)

async function packBundle(info: BundleInfo, file: string) {
  const stage = `${file}.stage`
  fs.rmSync(stage, {recursive: true, force: true})

  for (const [from, to] of Object.entries(PARTS)) {
    fs.cpSync(path.join(ROOT, from), path.join(stage, to), {
      recursive: true,
      filter: source => !source.endsWith('.map'),
    })
  }

  fs.writeFileSync(
    path.join(stage, BUNDLE_INFO),
    `${JSON.stringify(info, null, 2)}\n`
  )

  fs.rmSync(file, {force: true})
  // `dot`: the modules Vite kept from `node_modules/.bun`.
  await createPackageWithOptions(stage, file, {dot: true})
  fs.rmSync(stage, {recursive: true})
}

function run(command: string, args: string[], cwd: string) {
  const result = spawnSync(command, args, {cwd, encoding: 'utf8'})

  if (result.status !== 0) {
    throw new Error(
      `${command} ${args.join(' ')} failed in ${cwd}:\n${result.stdout}${result.stderr}`
    )
  }

  return result.stdout.trim()
}

export async function buildBundle(version: string, file: string) {
  console.log('Building the app in production mode…')

  for (const part of [
    'app/main',
    'app/preload',
    'app/renderer',
    'app/extractor',
    'app/provider-host',
  ]) {
    run(
      process.execPath,
      ['x', 'vite', 'build', '--mode', 'production'],
      path.join(ROOT, part)
    )
  }

  await packBundle(
    BundleInfoSchema.parse({
      version,
      commit: run('git', ['rev-parse', 'HEAD'], ROOT),
      minShell: shell.minShell,
    }),
    file
  )
}

/** The maps `packBundle` left out, by their path in the bundle. */
export function copySourceMaps(to: string) {
  for (const [from, inBundle] of Object.entries(PARTS)) {
    fs.cpSync(path.join(ROOT, from), path.join(to, inBundle), {
      recursive: true,
      filter: source =>
        source.endsWith('.map') || fs.statSync(source).isDirectory(),
    })
  }
}

export function infoIn(file: string) {
  return BundleInfoSchema.parse(
    JSON.parse(extractFile(file, BUNDLE_INFO).toString('utf8'))
  )
}

export function migrationsIn(file: string) {
  return listPackage(file, {isPack: false}).flatMap(entry => {
    const name = /^\/main\/drizzle\/([^/]+)\/migration\.sql$/.exec(entry)?.[1]

    return name === undefined ? [] : [name]
  })
}

export function signBundle(file: string, privateKeyPem: string) {
  const signature = signBytes(fs.readFileSync(file), privateKeyPem)
  fs.writeFileSync(`${file}.sig`, `${signature}\n`)

  return signature
}

interface ListedBundleOptions {
  info: BundleInfo
  file: string
  signature: string
}

function devManifest() {
  return ManifestSchema.parse(
    JSON.parse(
      fs.readFileSync(
        path.join(
          ROOT,
          'app/main/src/modules/vendor-programs/dev-manifest.json'
        ),
        'utf8'
      )
    )
  )
}

export function pinnedReports() {
  return devManifest().reports
}

export function listedBundle({info, file, signature}: ListedBundleOptions) {
  const bytes = fs.readFileSync(file)
  const {vendorPrograms, linuxHelpers} = devManifest()

  return {
    ...info,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    size: bytes.length,
    signature,
    vendorPrograms,
    linuxHelpers,
  }
}

interface ManifestOptions extends ListedBundleOptions {
  sequence: number
  expires: Date
  generation: number
}

export function manifestFor({
  sequence,
  expires,
  generation,
  ...bundle
}: ManifestOptions): SignedManifest {
  return SignedManifestSchema.parse({
    sequence,
    expires: expires.toISOString(),
    bundles: [listedBundle(bundle)],
    shell: {generation, tag: `shell-${generation}`, files: {}},
    reports: pinnedReports(),
  })
}

export function writeManifest(
  file: string,
  manifest: SignedManifest,
  privateKeyPem: string
) {
  const fields = z.record(z.string(), z.json()).parse(manifest)
  fs.writeFileSync(file, signManifest(fields, privateKeyPem))
}
