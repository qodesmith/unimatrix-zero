import type {SignedManifest} from '@uz/contract/manifest'

import {expect, it} from 'vitest'

import {TEST_PRIVATE_KEY, manifestFor} from '../shell/scripts/bundle'
import {nextManifest} from './release-manifest.ts'

const [template] = manifestFor({
  info: {version: '1.0.0', commit: 'a'.repeat(40), minShell: 1},
  // Any file: only its hash and size are read.
  file: TEST_PRIVATE_KEY,
  signature: `${'A'.repeat(86)}==`,
  sequence: 1,
  expires: new Date(0),
  generation: 1,
}).bundles

if (!template) throw new Error('manifestFor lists its bundle')

const listed = template

function release(
  current: SignedManifest | null,
  version: string,
  {minShell = 1, issue}: {minShell?: number; issue: number}
) {
  return nextManifest({
    current,
    bundle: {...listed, version, minShell},
    shell: {generation: minShell, tag: `shell-${minShell}`, files: {}},
    fixed: [{issue, version, fingerprints: [], duplicates: []}],
    reports: undefined,
    now: new Date('2027-01-01T00:00:00Z'),
  })
}

it('keeps the newest bundle an older shell can still run, and drops the ones nobody needs', () => {
  const first = release(null, '1.9.0', {issue: 1})
  const second = release(first, '1.10.0', {issue: 2})
  const third = release(second, '2.0.0', {minShell: 2, issue: 3})

  expect(third.bundles.map(({version}) => version)).toEqual(['2.0.0', '1.10.0'])
})

it('lists what the last five releases fixed, an issue fixed twice under the newer one', () => {
  let manifest: SignedManifest | null = null

  for (const [version, issue] of [
    ['1.0.0', 1],
    ['1.1.0', 2],
    ['1.2.0', 3],
    ['1.3.0', 4],
    ['1.4.0', 5],
    ['1.5.0', 2],
  ] as const) {
    manifest = release(manifest, version, {issue})
  }

  expect(manifest?.fixed?.map(({issue, version}) => [issue, version])).toEqual([
    [2, '1.5.0'],
    [5, '1.4.0'],
    [4, '1.3.0'],
    [3, '1.2.0'],
    [1, '1.0.0'],
  ])
})
