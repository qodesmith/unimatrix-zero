import {generateKeyPairSync} from 'node:crypto'
import {describe, expect, it} from 'vitest'

import {
  NO_ANSWER,
  WorkerSettingsSchema,
  answersVerdict,
  hasSecret,
  keptRequests,
  pinVerdict,
  pkcs8Of,
  workerUrlOf,
} from './relay-deploy-checks.ts'

const NOW = new Date('2026-12-17T12:00:00Z')

function daysAgo(days: number) {
  return new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000)
}

describe('pinVerdict', () => {
  it('stops while a Dependabot PR moving Wrangler is open, and names it', () => {
    expect(
      pinVerdict({
        pinned: '4.175.0',
        latest: '4.176.0',
        pinMovedAt: daysAgo(3),
        now: NOW,
        openBumps: [{number: 512, title: 'Relay: bump wrangler to 4.176.0'}],
      })
    ).toEqual({
      kind: 'stop',
      lines: [
        'Wrangler 4.175.0 has a newer version waiting. Merge it, then deploy:',
        '  #512 Relay: bump wrangler to 4.176.0',
      ],
    })
  })

  it('deploys a pin that is the latest release', () => {
    expect(
      pinVerdict({
        pinned: '4.175.0',
        latest: '4.175.0',
        pinMovedAt: daysAgo(200),
        now: NOW,
        openBumps: [],
      }).kind
    ).toBe('current')
  })

  it('deploys a pin behind a release still in its cooldown, and says so', () => {
    expect(
      pinVerdict({
        pinned: '4.175.0',
        latest: '4.176.0',
        pinMovedAt: daysAgo(60),
        now: NOW,
        openBumps: [],
      })
    ).toEqual({
      kind: 'behind',
      lines: [
        'Wrangler 4.176.0 is out; the pin is 4.175.0. Dependabot proposes it once it’s past its cooldown.',
      ],
    })
  })

  it('stops when the pin has sat behind a newer release for over 60 days, since Dependabot has stopped', () => {
    const verdict = pinVerdict({
      pinned: '4.175.0',
      latest: '4.190.0',
      pinMovedAt: daysAgo(61),
      now: NOW,
      openBumps: [],
    })

    expect(verdict.kind).toBe('stop')
    expect(verdict).toHaveProperty(
      'lines.0',
      'Wrangler is pinned at 4.175.0, unmoved for 61 days, and 4.190.0 is out.'
    )
  })
})

describe('workerUrlOf', () => {
  it('finds the address wrangler deploy printed', () => {
    const output = [
      'Uploaded unimatrix-zero-relay (2.31 sec)',
      'Deployed unimatrix-zero-relay triggers (0.81 sec)',
      '  https://unimatrix-zero-relay.example.workers.dev',
      'Current Version ID: 1b2c',
    ].join('\n')

    expect(workerUrlOf(output)).toBe(
      'https://unimatrix-zero-relay.example.workers.dev'
    )
  })

  it('is null when no address was printed', () => {
    expect(workerUrlOf('Uploaded unimatrix-zero-relay')).toBeNull()
  })
})

describe('keptRequests', () => {
  it('finds nothing kept when logs, traces, Logpush and Tail Workers are off', () => {
    const settings = WorkerSettingsSchema.parse({
      logpush: false,
      observability: {
        enabled: false,
        logs: {enabled: false, invocation_logs: false},
        traces: {enabled: false},
      },
      tail_consumers: [],
    })

    expect(keptRequests(settings)).toEqual([])
  })

  it('names each setting that keeps requests', () => {
    const settings = WorkerSettingsSchema.parse({
      logpush: true,
      observability: {
        enabled: true,
        head_sampling_rate: 1,
        logs: {enabled: true, invocation_logs: true, persist: true},
        traces: {enabled: true, persist: true},
      },
      tail_consumers: [{name: 'log-consumer'}],
    })

    expect(keptRequests(settings)).toEqual([
      'Logpush is on.',
      'Observability is on.',
      'Workers Logs are on.',
      'Invocation logs are on.',
      'Traces are on.',
      'A Tail Worker reads its requests.',
    ])
  })

  it('finds nothing kept when invocation logs read on but logs themselves are off, as Cloudflare reports them for this Worker', () => {
    const settings = WorkerSettingsSchema.parse({
      logpush: false,
      observability: {
        enabled: false,
        logs: {enabled: false, invocation_logs: true},
        traces: {enabled: false},
      },
      tail_consumers: [],
    })

    expect(keptRequests(settings)).toEqual([])
  })

  it('finds nothing kept when Cloudflare answers with no observability at all', () => {
    expect(
      keptRequests(
        WorkerSettingsSchema.parse({observability: null, tail_consumers: null})
      )
    ).toEqual([])
  })
})

function githubKey() {
  return generateKeyPairSync('rsa', {modulusLength: 2048})
    .privateKey.export({type: 'pkcs1', format: 'pem'})
    .toString()
}

async function importsInWebCrypto(pem: string) {
  const der = Buffer.from(pem.replaceAll(/-----[A-Z ]+-----|\s/g, ''), 'base64')

  await crypto.subtle.importKey(
    'pkcs8',
    der,
    {name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256'},
    false,
    ['sign']
  )
}

describe('pkcs8Of', () => {
  it('turns the key GitHub hands out into one the relay’s WebCrypto imports', async () => {
    const original = githubKey()

    const converted = pkcs8Of(original) ?? ''

    expect(converted).toMatch(/^-----BEGIN PRIVATE KEY-----/)
    await expect(importsInWebCrypto(converted)).resolves.toBeUndefined()
  })

  it('is null for text that is no private key', () => {
    expect(pkcs8Of('my GitHub App notes')).toBeNull()
  })
})

describe('hasSecret', () => {
  it('finds a secret wrangler secret list names, and only that one', () => {
    const listed = JSON.stringify([
      {name: 'GITHUB_APP_PRIVATE_KEY', type: 'secret_text'},
    ])

    expect(hasSecret(listed, 'GITHUB_APP_PRIVATE_KEY')).toBe(true)
    expect(
      hasSecret(
        JSON.stringify([{name: 'SOME_OTHER_SECRET', type: 'secret_text'}]),
        'GITHUB_APP_PRIVATE_KEY'
      )
    ).toBe(false)
  })
})

describe('answersVerdict', () => {
  it('is right when a GET gets 405 and an empty POST gets 400', () => {
    expect(answersVerdict(405, 400)).toBe('right')
  })

  it('waits while a new address answers 404, or not at all', () => {
    expect(answersVerdict(404, 404)).toBe('not-live-yet')
    expect(answersVerdict(NO_ANSWER, NO_ANSWER)).toBe('not-live-yet')
  })

  it('waits while the address goes live between the GET and the POST', () => {
    expect(answersVerdict(405, 404)).toBe('not-live-yet')
  })

  it('is wrong when the relay answers, but not as it should', () => {
    expect(answersVerdict(500, 400)).toBe('wrong')
    expect(answersVerdict(404, 500)).toBe('wrong')
  })
})
