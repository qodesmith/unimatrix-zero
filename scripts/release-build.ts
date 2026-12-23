import type {Context, Target} from './release-context.ts'
import type {FetchedManifest} from './release-manifest.ts'

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {
  BUILT_IN_BUNDLE,
  BUNDLE_INFO,
  MANIFEST_FILE,
} from '../shell/src/modules/bundle-files/main'
import {publicKeyOf, verifyBytes} from '../shell/src/modules/signature/main'
import {step, stop} from './relay-run.ts'
import {BUNDLE_ASSET} from './release-context.ts'
import {sha256Of} from './release-kept.ts'
import {newestBundle} from './release-manifest.ts'

const INSTALLER = /\.(?:dmg|exe|AppImage)$/
const INSTALLERS = 5

/** The newest published bundle this shell runs, checked against the manifest. */
async function publishedBuiltIn(
  context: Context,
  {manifest, text}: FetchedManifest
) {
  const bundle = newestBundle(
    manifest.bundles.filter(
      listed => listed.minShell <= context.config.generation
    )
  )

  if (!bundle)
    stop([`No published bundle runs on shell ${context.config.generation}.`])

  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-built-in-'))
  const file = path.join(folder, BUILT_IN_BUNDLE)

  await context.gh([
    'release',
    'download',
    `v${bundle.version}`,
    '--pattern',
    BUNDLE_ASSET,
    '--output',
    file,
  ])

  if (
    sha256Of(file) !== bundle.sha256 ||
    !verifyBytes(
      fs.readFileSync(file),
      bundle.signature,
      publicKeyOf(context.config.publicKey)
    )
  ) {
    stop([
      `The published ${bundle.version} isn’t the bundle the manifest lists. Nothing was released: find out who changed it.`,
    ])
  }

  const {version, commit, minShell: needs} = bundle
  fs.writeFileSync(`${file}.sig`, `${bundle.signature}\n`)
  fs.writeFileSync(
    path.join(folder, BUNDLE_INFO),
    `${JSON.stringify({version, commit, minShell: needs})}\n`
  )

  fs.writeFileSync(path.join(folder, MANIFEST_FILE), text)

  return folder
}

async function buildInstallers(context: Context, tag: string, builtIn: string) {
  for (const command of context.config.commands.prepareInstallers)
    context.show(command)

  fs.rmSync(context.config.installersFolder, {recursive: true, force: true})
  context.show(context.config.commands.buildInstallers(builtIn))

  const built = fs
    .readdirSync(context.config.installersFolder)
    .filter(name => INSTALLER.test(name))

  if (built.length !== INSTALLERS) {
    stop([`Expected ${INSTALLERS} installers, got ${built.join(', ')}.`])
  }

  for (const name of built) {
    fs.copyFileSync(
      path.join(context.config.installersFolder, name),
      path.join(context.kept.assetsFolder(tag), name)
    )
  }
}

/** Returns the bundle the live tests run. */
export async function build(
  context: Context,
  tag: string,
  target: Target,
  fetched: FetchedManifest | null
) {
  step(`Building ${tag}`)

  if (target.kind === 'bundle') {
    const file = path.join(context.kept.assetsFolder(tag), BUNDLE_ASSET)
    context.show(
      context.config.commands.buildBundle(
        target.version,
        file,
        context.kept.sourceMaps(tag)
      )
    )

    return file
  }

  if (!fetched) return stop(['A shell needs a published bundle.'])

  const builtIn = await publishedBuiltIn(context, fetched)
  await buildInstallers(context, tag, builtIn)

  return path.join(builtIn, BUILT_IN_BUNDLE)
}
