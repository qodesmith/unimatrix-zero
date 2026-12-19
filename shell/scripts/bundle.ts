import type {BundleInfo, SignedManifest} from '@uz/contract/manifest'

import {createPackageWithOptions} from '@electron/asar'
import {ManifestSchema, SignedManifestSchema} from '@uz/contract/manifest'
import {createHash} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {z} from 'zod'

import {BUNDLE_INFO} from '../src/modules/bundle-files/main'
import {signBytes, signManifest} from '../src/modules/signature/main'

const ROOT = path.resolve(import.meta.dirname, '../..')

/**
 * Where each built package goes in the bundle, as main's `bundle-folders`
 * expects.
 */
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

/**
 * Packs the built packages into one `.asar` with its `bundle.json`. Source maps
 * stay out: they are kept on the maintainer's machine, never shipped.
 */
export async function packBundle(info: BundleInfo, file: string) {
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

/** Writes the bundle's detached signature beside it, and returns it. */
export function signBundle(file: string, privateKeyPem: string) {
  const signature = signBytes(fs.readFileSync(file), privateKeyPem)
  fs.writeFileSync(`${file}.sig`, `${signature}\n`)

  return signature
}

interface ManifestOptions {
  info: BundleInfo
  file: string
  signature: string
  sequence: number
  expires: Date
  generation: number
}

/** A manifest listing one bundle, with the vendor programs it was built with. */
export function manifestFor(options: ManifestOptions): SignedManifest {
  const {info, file, signature, sequence, expires, generation} = options
  const bytes = fs.readFileSync(file)

  const pins = ManifestSchema.parse(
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

  return SignedManifestSchema.parse({
    sequence,
    expires: expires.toISOString(),
    bundles: [
      {
        ...info,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        size: bytes.length,
        signature,
        vendorPrograms: pins.vendorPrograms,
        linuxHelpers: pins.linuxHelpers,
      },
    ],
    shell: {generation, tag: `shell-${generation}`, files: {}},
    reports: pins.reports,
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
