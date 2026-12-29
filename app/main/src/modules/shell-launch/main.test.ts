import type {Launch} from '@uz/contract/launch'
import type {SignedManifest} from '@uz/contract/manifest'

import {DEV_MANIFEST} from '#modules/vendor-programs/main'
import {SHELL_EVENTS} from '@uz/contract/launch'
import {EventEmitter} from 'node:events'
import {describe, expect, it} from 'vitest'

import {goodTeller, reportsChannel, takeLaunch} from './main'

const RELAY = {
  relay: 'https://relay.example',
  repo: 'owner/repo',
  issuesOpen: false,
}

function signedManifest(fields: Partial<SignedManifest>) {
  return {
    sequence: 1,
    expires: '2027-01-01T00:00:00.000Z',
    bundles: [
      {
        version: '1.0.0',
        commit: 'a'.repeat(40),
        minShell: 1,
        sha256: 'b'.repeat(64),
        size: 1,
        signature: `${'A'.repeat(86)}==`,
        vendorPrograms: DEV_MANIFEST.vendorPrograms,
        linuxHelpers: DEV_MANIFEST.linuxHelpers,
      },
    ],
    shell: {generation: 1, tag: 'shell-1', files: {}},
    ...fields,
  }
}

function shellAnswering(answered: Omit<Launch, 'updates' | 'failed'>) {
  const launch: Launch = {
    ...answered,
    updates: {
      manifestUrl: 'https://updates.example/manifest.json',
      releasesUrl: 'https://updates.example/releases',
      publicKey: 'key',
    },
    failed: [],
  }

  const app = new EventEmitter()
  app.on(SHELL_EVENTS.takeLaunch, (take: (answer: Launch) => void) =>
    take(launch)
  )

  return app
}

describe('where Reports go', () => {
  it('follows the signed manifest in an installed app', () => {
    const launch = takeLaunch(
      shellAnswering({
        version: '1.0.0',
        generation: 3,
        manifest: signedManifest({reports: RELAY}),
      })
    )

    expect(launch?.version).toBe('1.0.0')
    expect(reportsChannel(launch, DEV_MANIFEST)).toEqual(RELAY)
  })

  it('still follows a signed manifest that adds a field inside `reports` and a vendor program', () => {
    const base = signedManifest({})
    const [bundle] = base.bundles

    const launch = takeLaunch(
      shellAnswering({
        version: '1.0.0',
        generation: 3,
        manifest: {
          ...base,
          bundles: [
            {
              ...bundle,
              vendorPrograms: {
                ...DEV_MANIFEST.vendorPrograms,
                gemini: DEV_MANIFEST.vendorPrograms.claude,
              },
            },
          ],
          reports: {...RELAY, labels: ['bug']},
        },
      })
    )

    expect(reportsChannel(launch, DEV_MANIFEST)).toEqual(RELAY)
  })

  it('is off when the signed manifest drops `reports`, whatever the dev manifest says', () => {
    const launch = takeLaunch(
      shellAnswering({
        version: '1.0.0',
        generation: 3,
        manifest: signedManifest({}),
      })
    )

    expect(
      reportsChannel(launch, {...DEV_MANIFEST, reports: RELAY})
    ).toBeUndefined()
  })

  it('follows the dev manifest in a dev run, which has no loader', () => {
    const launch = takeLaunch(new EventEmitter())

    expect(reportsChannel(launch, {...DEV_MANIFEST, reports: RELAY})).toEqual(
      RELAY
    )
  })
})

describe('once the window has rendered', () => {
  it('lets the last good bundle go only after the shell has marked this one good, and once a launch', () => {
    const app = new EventEmitter()
    const happened: string[] = []
    app.on(SHELL_EVENTS.good, () => happened.push('marked good'))
    const tellGood = goodTeller(app, () => happened.push('let go'))

    tellGood()

    expect(happened).toEqual(['marked good', 'let go'])

    tellGood()

    expect(happened.filter(event => event === 'let go')).toHaveLength(1)
  })

  it('keeps the last good bundle when the shell couldn’t mark this one good, even after the window reloads', () => {
    const app = new EventEmitter()
    let letGo = false
    app.once(SHELL_EVENTS.good, () => {
      throw new Error('ENOSPC')
    })

    const tellGood = goodTeller(app, () => {
      letGo = true
    })

    expect(tellGood).toThrow('ENOSPC')
    tellGood()

    expect(letGo).toBe(false)
  })
})
