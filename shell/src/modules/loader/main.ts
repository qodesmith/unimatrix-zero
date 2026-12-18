import type {Launches} from '#modules/launches/main'
import type {ManifestFields} from '#modules/signature/main'
import type {BundleInfo} from '@uz/contract/manifest'
import type {KeyObject} from 'node:crypto'

import {
  BUILT_IN_BUNDLE,
  BUNDLE_INFO,
  MANIFEST_FILE,
} from '#modules/bundle-files/main'
import {
  bundleOrder,
  putBack,
  readLaunches,
  settle,
  writeLaunches,
} from '#modules/launches/main'
import {verifiedManifest, verifyBytes} from '#modules/signature/main'
import {BundleInfoSchema} from '@uz/contract/manifest'
import fs from 'node:fs'
import path from 'node:path'
import wholeFiles from 'original-fs'
import {z} from 'zod'

interface LoaderOptions {
  userData: string
  /** The folder the shell ships its built-in copy and manifest in. */
  builtIn: string
  key: KeyObject
  /** This shell's generation, which a bundle's `minShell` is checked against. */
  generation: number
}

export interface Chosen {
  asar: string
  info: BundleInfo
  /** The fields of the newest manifest that checked, or null. */
  manifest: ManifestFields | null
  bundlesDir: string
  /** No launch was recorded before this one. */
  first: boolean
  builtInVersion: string | null
}

function bundlesDirOf(userData: string) {
  return path.join(userData, 'bundles')
}

/**
 * Picks the bundle to run, or null when no bundle on disk checks. Every bundle
 * it returns was checked against `key` just now.
 */
export function chooseBundle(options: LoaderOptions): Chosen | null {
  const bundlesDir = bundlesDirOf(options.userData)
  const recorded = readLaunches(bundlesDir)
  const {launches, restore} = settle(recorded)

  if (restore) {
    try {
      putBack(restore)
    } catch (error) {
      process.stderr.write(
        `Could not put the database back: ${String(error)}\n`
      )
    }
  }

  const builtInVersion = installBuiltIn(bundlesDir, options)

  for (const version of bundleOrder(
    onDiskVersions(bundlesDir),
    launches,
    builtInVersion
  )) {
    const asar = path.join(bundlesDir, `${version}.asar`)
    const info = checkedBundle(asar, options)

    if (info?.version !== version) continue

    const manifest = newestManifest(launches, options)

    writeLaunches(bundlesDir, {
      ...launches,
      sequence: manifest?.sequence ?? launches.sequence,
    })

    return {
      asar,
      info,
      manifest: manifest?.fields ?? null,
      bundlesDir,
      first: recorded === null,
      builtInVersion,
    }
  }

  writeLaunches(bundlesDir, launches)

  return null
}

function onDiskVersions(bundlesDir: string) {
  return fs
    .readdirSync(bundlesDir)
    .filter(name => name.endsWith('.asar'))
    .map(name => name.slice(0, -'.asar'.length))
}

/** A bundle whose bytes match its signature and which this shell can run. */
function checkedBundle(
  asar: string,
  {key, generation}: LoaderOptions
): BundleInfo | null {
  let bytes: Buffer
  let signature: string

  try {
    bytes = wholeFiles.readFileSync(asar)
    signature = fs.readFileSync(`${asar}.sig`, 'utf8').trim()
  } catch {
    return null
  }

  if (!verifyBytes(bytes, signature, key)) return null

  const info = readInfo(asar)

  return info && info.minShell <= generation ? info : null
}

/**
 * Electron's `fs` reads inside an `.asar` as a folder; `original-fs` reads and
 * writes the archive as a file.
 */
function readInfo(asar: string) {
  try {
    return BundleInfoSchema.parse(
      JSON.parse(fs.readFileSync(path.join(asar, BUNDLE_INFO), 'utf8'))
    )
  } catch {
    return null
  }
}

/**
 * Copies the built-in copy into `bundles/` once it checks, and returns its
 * version. Its version comes from the `bundle.json` beside it, unsigned: the
 * one inside must match, or `chooseBundle` skips it.
 */
function installBuiltIn(bundlesDir: string, options: LoaderOptions) {
  fs.mkdirSync(bundlesDir, {recursive: true})
  const shipped = readBuiltIn(options.builtIn)

  if (!shipped) return null

  const {bytes, signature, version} = shipped
  const asar = path.join(bundlesDir, `${version}.asar`)

  if (sameInstalled(asar, bytes, signature)) return version

  if (!verifyBytes(bytes, signature, options.key)) return null

  wholeFiles.writeFileSync(asar, bytes)
  fs.writeFileSync(`${asar}.sig`, `${signature}\n`)

  return version
}

function readBuiltIn(builtIn: string) {
  const source = path.join(builtIn, BUILT_IN_BUNDLE)

  try {
    const {version} = BundleInfoSchema.parse(
      JSON.parse(fs.readFileSync(path.join(builtIn, BUNDLE_INFO), 'utf8'))
    )

    return {
      bytes: wholeFiles.readFileSync(source),
      signature: fs.readFileSync(`${source}.sig`, 'utf8').trim(),
      version,
    }
  } catch {
    return null
  }
}

function sameInstalled(asar: string, bytes: Buffer, signature: string) {
  try {
    return (
      fs.readFileSync(`${asar}.sig`, 'utf8').trim() === signature &&
      wholeFiles.readFileSync(asar).equals(bytes)
    )
  } catch {
    return false
  }
}

const SequenceSchema = z.object({sequence: z.int().nonnegative()})

/**
 * The saved manifest or the built-in one, whichever checks with the higher
 * `sequence`. One below a `sequence` already seen is refused.
 */
function newestManifest(
  {sequence}: Launches,
  {userData, builtIn, key}: LoaderOptions
) {
  const checked = [
    path.join(userData, MANIFEST_FILE),
    path.join(builtIn, MANIFEST_FILE),
  ]
    .flatMap(file => {
      let text: string

      try {
        text = fs.readFileSync(file, 'utf8')
      } catch {
        return []
      }

      const fields = verifiedManifest(text, key)
      const parsed = SequenceSchema.safeParse(fields)

      return fields && parsed.success
        ? [{fields, sequence: parsed.data.sequence}]
        : []
    })
    .filter(manifest => manifest.sequence >= sequence)
    .toSorted((a, b) => b.sequence - a.sequence)

  return checked[0] ?? null
}
