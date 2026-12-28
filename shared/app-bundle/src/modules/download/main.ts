import type {UpdateSource} from '@uz/contract/launch'
import type {ListedBundle} from '@uz/contract/manifest'

import {
  BUNDLE_ASSET,
  compareVersions,
  MANIFEST_FILE,
  onceUnlocked,
} from '#modules/app-bundle/main'
import {
  publicKeyOf,
  verifiedManifest,
  verifyBytes,
} from '#modules/signature/main'
import {SignedManifestSchema} from '@uz/contract/manifest'
import {createHash} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
// Electron's own `fs` takes any path ending in `.asar` for an archive.
import wholeFiles from 'original-fs'

export class UnverifiedUpdate extends Error {}

export async function fetchManifest(
  {manifestUrl, publicKey}: UpdateSource,
  signal: AbortSignal
) {
  const response = await fetch(manifestUrl, {cache: 'no-store', signal})

  if (!response.ok) {
    throw new Error(`The manifest answered ${response.status}.`)
  }

  const text = await response.text()

  // A hotel's sign-in page answers too: that is no manifest, not a bad one.
  JSON.parse(text)

  const parsed = SignedManifestSchema.safeParse(
    verifiedManifest(text, publicKeyOf(publicKey))
  )

  if (!parsed.success)
    throw new UnverifiedUpdate('The manifest doesn’t verify.')

  return {text, manifest: parsed.data}
}

/** The loader reads it on the next launch. */
export function saveManifest(userData: string, text: string) {
  const file = path.join(userData, MANIFEST_FILE)
  fs.writeFileSync(`${file}.part`, text)
  onceUnlocked(() => fs.renameSync(`${file}.part`, file))
}

interface NewestOptions {
  generation: number
  newerThan: string
  failed: string[]
}

export function newestBundle(
  bundles: ListedBundle[],
  {generation, newerThan, failed}: NewestOptions
) {
  return bundles
    .filter(
      ({version, minShell}) =>
        minShell <= generation &&
        compareVersions(version, newerThan) > 0 &&
        !failed.includes(version)
    )
    .toSorted((a, b) => compareVersions(b.version, a.version))[0]
}

interface DownloadOptions {
  source: UpdateSource
  bundlesDir: string
  signal: AbortSignal
  onReceived?: (bytes: number) => void
}

async function bytesOf(
  url: string,
  size: number,
  {signal, onReceived}: DownloadOptions
) {
  const response = await fetch(url, {signal})

  if (!response.ok || !response.body) {
    throw new Error(`The download answered ${response.status}.`)
  }

  const chunks: Uint8Array[] = []
  let received = 0

  for await (const chunk of response.body) {
    received += chunk.byteLength

    if (received > size) {
      throw new UnverifiedUpdate('The bundle is larger than the manifest says.')
    }

    chunks.push(chunk)
    onReceived?.(received)
  }

  if (received < size) throw new Error('The download was cut short.')

  return Buffer.concat(chunks)
}

/**
 * Checks the bundle, then leaves it beside its place. The next launch runs
 * whatever `install` puts in place.
 */
export async function downloadBundle(
  {version, size, sha256, signature}: ListedBundle,
  options: DownloadOptions
) {
  const {source, bundlesDir} = options

  const bytes = await bytesOf(
    `${source.releasesUrl}/v${version}/${BUNDLE_ASSET}`,
    size,
    options
  )

  if (
    createHash('sha256').update(bytes).digest('hex') !== sha256 ||
    !verifyBytes(bytes, signature, publicKeyOf(source.publicKey))
  ) {
    throw new UnverifiedUpdate('The bundle doesn’t match the manifest.')
  }

  const asar = path.join(bundlesDir, `${version}.asar`)
  const incoming = path.join(bundlesDir, `${version}.download`)
  fs.mkdirSync(bundlesDir, {recursive: true})
  fs.writeFileSync(incoming, bytes)

  return {
    install() {
      fs.writeFileSync(`${asar}.sig`, `${signature}\n`)
      onceUnlocked(() => wholeFiles.renameSync(incoming, asar))
    },
    discard() {
      fs.rmSync(incoming, {force: true})
    },
  }
}
