import type {ReleaseConfig} from './release-context.ts'

import {RELEASE_PUBLIC_KEY} from '@uz/app-bundle/signature'
import path from 'node:path'

import shell from '../shell/package.json' with {type: 'json'}
import {appData} from './dev-data.ts'

const root = path.resolve(import.meta.dirname, '..')

export function isVersion(text: string) {
  return /^\d+\.\d+\.\d+$/.test(text)
}

export const releaseConfig: ReleaseConfig = {
  root,
  kept: path.join(appData(), 'unimatrix-zero-releases'),
  manifestUrl: 'https://unimatrixzero.dev/manifest.json',
  publicKey: RELEASE_PUBLIC_KEY,
  generation: Number(shell.version.split('.')[0]),
  minShell: shell.minShell,
  installersFolder: path.join(root, 'shell/out/release'),
  commands: {
    buildBundle: (version, out, maps) => [
      'bun',
      'shell/scripts/build-bundle.ts',
      '--version',
      version,
      '--out',
      out,
      '--source-maps',
      maps,
    ],
    prepareInstallers: ['git-exe', 'admin-exe'].map(program => [
      'bun',
      'scripts/build-windows-exe.ts',
      program,
    ]),
    buildInstallers: builtIn => [
      'bun',
      'shell/scripts/package.ts',
      '--all',
      '--built-in',
      builtIn,
    ],
    liveTests: bundle => ['bun', 'scripts/release-live.ts', '--bundle', bundle],
  },
}
