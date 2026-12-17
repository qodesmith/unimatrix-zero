import type {ReportsDeps} from './main'
import type {DiagnosticEntry} from '@uz/contract/diagnostics'
import type {ReportsChannel} from '@uz/contract/manifest'

import {ReportSchema} from '@uz/contract/reports'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, expect, it} from 'vitest'
import {z} from 'zod'

import {createReports} from './main'
import {reportText} from './report-text'

const LAUNCHED_AT = '2026-12-01T09:00:00.000Z'

let root: string
let sentFile: string
let entries: DiagnosticEntry[]

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-reports-'))
  sentFile = path.join(root, 'sent-reports.json')
  entries = []
})

afterEach(() => {
  fs.rmSync(root, {recursive: true, force: true})
})

function entry(
  at: string,
  fields: Partial<DiagnosticEntry> = {}
): DiagnosticEntry {
  return {
    at,
    launchedAt: LAUNCHED_AT,
    appVersion: '1.2.0',
    process: 'renderer',
    provider: null,
    fatal: false,
    exit: null,
    errorClass: 'TypeError',
    code: null,
    causes: [],
    frames: [
      {module: 'renderer/src/app.tsx', function: 'render', line: 4, column: 2},
    ],
    lastCommand: null,
    ...fields,
  }
}

function reports(overrides: Partial<ReportsDeps> = {}) {
  return createReports({
    entries: () => entries,
    about: {
      appVersion: '1.2.0',
      electronVersion: '45.4.1',
      platform: 'darwin',
      arch: 'arm64',
    },
    vendorVersion: provider => (provider === 'claude' ? '2.1.307' : '0.163.0'),
    channel: undefined,
    fetch: async () => {
      throw new Error('No relay in this test.')
    },
    isOnline: () => true,
    now: () => new Date('2026-12-02T09:00:00.000Z'),
    newId: () => crypto.randomUUID(),
    clipboard: {writeText: async () => undefined},
    openExternal: async () => undefined,
    lastCommand: () => null,
    sentFile,
    ...overrides,
  })
}

function writeSent(
  sent: {issue: number; fingerprint: string; version: string}[]
) {
  fs.writeFileSync(
    sentFile,
    JSON.stringify(sent.map(fields => ({...fields, at: LAUNCHED_AT})))
  )
}

it('lists the newest of each problem first, at most 10, with the issue a Report of it from this version went to', () => {
  entries = [
    entry('2026-12-01T10:00:00.000Z', {errorClass: 'RangeError'}),
    entry('2026-12-01T12:00:00.000Z', {
      process: 'provider-host',
      provider: 'claude',
      errorClass: null,
      code: 'disk-full',
      frames: [],
    }),
    entry('2026-12-01T11:00:00.000Z', {errorClass: 'RangeError'}),
    ...Array.from({length: 9}, (_, index) =>
      entry(`2026-12-01T09:0${index}:00.000Z`, {errorClass: `Error${index}`})
    ),
  ]

  const [diskFull, range] = reports().problems()

  writeSent([
    {issue: 12, fingerprint: diskFull?.fingerprint ?? '', version: '1.2.0'},
    {issue: 13, fingerprint: range?.fingerprint ?? '', version: '1.1.0'},
  ])

  const listed = reports().problems()

  expect(listed).toEqual([
    {
      at: '2026-12-01T12:00:00.000Z',
      process: 'provider-host',
      provider: 'claude',
      fatal: false,
      errorClass: null,
      code: 'disk-full',
      fingerprint: expect.stringMatching(/^fp-[\da-f]{8}$/),
      reported: 12,
    },
    {
      at: '2026-12-01T11:00:00.000Z',
      process: 'renderer',
      provider: null,
      fatal: false,
      errorClass: 'RangeError',
      code: null,
      fingerprint: expect.stringMatching(/^fp-[\da-f]{8}$/),
      reported: null,
    },
    ...[
      'Error8',
      'Error7',
      'Error6',
      'Error5',
      'Error4',
      'Error3',
      'Error2',
      'Error1',
    ].map(errorClass => expect.objectContaining({errorClass})),
  ])
})

const CHANNEL: ReportsChannel = {
  relay: 'https://relay.example.workers.dev/reports',
  repo: 'qodesmith/intake',
  issuesOpen: true,
}

interface Posted {
  url: string
  init: RequestInit
}

let posted: Posted[]

beforeEach(() => {
  posted = []
})

function relayAnswering(answer: () => Promise<Response>) {
  return async (url: string, init: RequestInit) => {
    posted.push({url, init})

    return answer()
  }
}

function filing(issue: number) {
  return relayAnswering(async () => Response.json({issue}))
}

function postedReport(index = 0) {
  return ReportSchema.parse(
    JSON.parse(z.string().parse(posted[index]?.init.body))
  )
}

function oneProblem() {
  entries = [
    entry('2026-12-01T10:00:00.000Z', {
      process: 'provider-host',
      provider: 'claude',
      errorClass: null,
      code: 'disk-full',
      frames: [],
      lastCommand: 'prompt.send',
    }),
  ]

  const [problem] = reports().problems()

  return problem?.fingerprint ?? ''
}

it('posts to the relay, on Send, the exact Report the preview showed, with the entry’s error, its Provider’s program version and what the user was doing, and links the issue', async () => {
  const fingerprint = oneProblem()

  let ids = 0

  const sender = reports({
    channel: CHANNEL,
    fetch: filing(123),
    newId: () => `0000000${(ids += 1)}-0000-4000-8000-000000000000`,
  })

  const preview = sender.preview(fingerprint, '  It froze.\r\n')
  const sent = await sender.send(fingerprint, '  It froze.\r\n')

  expect(sent).toEqual({
    status: 'sent',
    issue: 123,
    link: 'https://github.com/qodesmith/intake/issues/123',
  })
  expect(posted.map(({url, init}) => [url, init.method, init.headers])).toEqual(
    [
      [
        'https://relay.example.workers.dev/reports',
        'POST',
        {'Content-Type': 'application/json'},
      ],
    ]
  )
  expect(postedReport()).toEqual({
    id: '00000001-0000-4000-8000-000000000000',
    appVersion: '1.2.0',
    electronVersion: '45.4.1',
    platform: 'darwin',
    arch: 'arm64',
    provider: 'claude',
    vendorVersion: '2.1.307',
    group: 'chat',
    lastCommand: 'prompt.send',
    error: {
      process: 'provider-host',
      fatal: false,
      exit: null,
      errorClass: null,
      code: 'disk-full',
      causes: [],
      frames: [],
      fingerprint,
    },
    description: 'It froze.',
  })
  expect(preview?.text).toBe(reportText(postedReport()))
})

it('makes a new id for the next Report once a send succeeds, and keeps it through a failed one', async () => {
  const fingerprint = oneProblem()

  let ids = 0
  let refuse = true

  const sender = reports({
    channel: CHANNEL,
    fetch: relayAnswering(async () =>
      refuse ? new Response(null, {status: 429}) : Response.json({issue: 9})
    ),
    newId: () => `0000000${(ids += 1)}-0000-4000-8000-000000000000`,
  })

  await sender.send('none', 'First')
  refuse = false
  await sender.send('none', 'First')
  await sender.send(fingerprint, '')

  expect(posted.map((_, index) => postedReport(index).id)).toEqual([
    '00000001-0000-4000-8000-000000000000',
    '00000001-0000-4000-8000-000000000000',
    '00000002-0000-4000-8000-000000000000',
  ])
})

it('makes a new id for a different Report, even when the first was only copied', async () => {
  let ids = 0

  const sender = reports({
    channel: CHANNEL,
    fetch: filing(9),
    newId: () => `0000000${(ids += 1)}-0000-4000-8000-000000000000`,
  })

  await sender.copy('none', 'First')
  await sender.send('none', 'Second')

  expect(postedReport().id).toBe('00000002-0000-4000-8000-000000000000')
})

it('links no issue while the manifest says issues can’t be opened', async () => {
  const fingerprint = oneProblem()

  const sent = await reports({
    channel: {...CHANNEL, issuesOpen: false},
    fetch: filing(123),
  }).send(fingerprint, '')

  expect(sent).toEqual({status: 'sent', issue: 123, link: null})
})

it('sends a problem once per version, saying which issue it went to, even after the app opens again', async () => {
  const fingerprint = oneProblem()
  const first = reports({channel: CHANNEL, fetch: filing(77)})
  await first.send(fingerprint, '')

  const again = await first.send(fingerprint, 'Still broken.')
  const relaunched = reports({channel: CHANNEL, fetch: filing(78)})

  expect(again).toEqual({status: 'reported-before', issue: 77})
  expect(await relaunched.send(fingerprint, '')).toEqual({
    status: 'reported-before',
    issue: 77,
  })
  expect(relaunched.preview(fingerprint, '')?.reported).toBe(77)
  expect(posted).toHaveLength(1)
})

it('sends again a problem reported from another version', async () => {
  const fingerprint = oneProblem()
  writeSent([{issue: 77, fingerprint, version: '1.1.0'}])

  const sent = await reports({channel: CHANNEL, fetch: filing(78)}).send(
    fingerprint,
    ''
  )

  expect(sent).toMatchObject({status: 'sent', issue: 78})
})

it('sends nothing offline', async () => {
  const fingerprint = oneProblem()

  const sent = await reports({
    channel: CHANNEL,
    fetch: filing(1),
    isOnline: () => false,
  }).send(fingerprint, '')

  expect(sent).toEqual({status: 'not-sent', reason: 'offline'})
  expect(posted).toEqual([])
})

it('sends nothing while the manifest names no relay', async () => {
  const fingerprint = oneProblem()

  const sent = await reports({fetch: filing(1)}).send(fingerprint, '')

  expect(sent).toEqual({status: 'not-sent', reason: 'off'})
  expect(posted).toEqual([])
})

it('counts a relay’s 429 as refused', async () => {
  const fingerprint = oneProblem()

  const sent = await reports({
    channel: CHANNEL,
    fetch: relayAnswering(async () => new Response(null, {status: 429})),
  }).send(fingerprint, '')

  expect(sent).toEqual({status: 'not-sent', reason: 'refused'})
})

it('counts an answer with no issue number as refused', async () => {
  const fingerprint = oneProblem()

  const sent = await reports({
    channel: CHANNEL,
    fetch: relayAnswering(async () => new Response('<html>Hello</html>')),
  }).send(fingerprint, '')

  expect(sent).toEqual({status: 'not-sent', reason: 'refused'})
})

it('counts a relay it can’t reach as unreachable', async () => {
  const fingerprint = oneProblem()

  const sent = await reports({
    channel: CHANNEL,
    fetch: relayAnswering(async () => {
      throw new TypeError('fetch failed')
    }),
  }).send(fingerprint, '')

  expect(sent).toEqual({status: 'not-sent', reason: 'unreachable'})
})

it('stops waiting for a relay that never answers, and counts it unreachable', async () => {
  const fingerprint = oneProblem()

  const sent = await reports({
    channel: CHANNEL,
    relayTimeoutMs: 1,
    fetch: async (_url, {signal}) =>
      new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason))
      }),
  }).send(fingerprint, '')

  expect(sent).toEqual({status: 'not-sent', reason: 'unreachable'})
})

it('makes a Report with no problem from what the user wrote and their last command, and shows no text until they write something', async () => {
  const sender = reports({
    channel: CHANNEL,
    fetch: filing(4),
    lastCommand: () => 'settings.update',
  })

  const empty = sender.preview('none', ' \n ')
  await sender.send('none', 'The sidebar is too narrow.')

  expect(empty).toEqual({text: null, reported: null})
  expect(postedReport()).toMatchObject({
    provider: null,
    vendorVersion: null,
    group: 'settings',
    lastCommand: 'settings.update',
    error: null,
    description: 'The sidebar is too narrow.',
  })
})

it('leaves out a last command an older version wrote that this one doesn’t have', async () => {
  entries = [entry('2026-12-01T10:00:00.000Z', {lastCommand: 'tree.vanished'})]
  const [problem] = reports().problems()
  const sender = reports({channel: CHANNEL, fetch: filing(4)})

  await sender.send(problem?.fingerprint ?? '', '')

  expect(postedReport()).toMatchObject({
    group: 'idle-or-background',
    lastCommand: null,
  })
})

it('makes no Report of a problem gone from Diagnostics', async () => {
  const fingerprint = oneProblem()
  entries = []
  const sender = reports({channel: CHANNEL, fetch: filing(4)})

  expect(sender.preview(fingerprint, '')).toBeNull()
  expect(await sender.send(fingerprint, '')).toBeNull()
  expect(posted).toEqual([])
})

it('copies the text the preview shows', async () => {
  const fingerprint = oneProblem()

  const copied: string[] = []

  const sender = reports({
    clipboard: {
      writeText: async text => {
        copied.push(text)
      },
    },
  })

  await sender.copy(fingerprint, 'It froze.')

  expect(copied).toEqual([sender.preview(fingerprint, 'It froze.')?.text])
})

function issueOpener(channel: ReportsChannel | undefined) {
  const copied: string[] = []
  const opened: string[] = []

  const sender = reports({
    channel,
    clipboard: {
      writeText: async text => {
        copied.push(text)
      },
    },
    openExternal: async url => {
      opened.push(url)
    },
  })

  return {sender, copied, opened}
}

it('copies the Report and opens a new issue filled with it, on the manifest’s repo', async () => {
  const fingerprint = oneProblem()
  const {sender, copied, opened} = issueOpener(CHANNEL)

  await sender.openIssue(fingerprint, 'It froze.')

  const [page] = opened.map(url => new URL(url))

  expect(copied).toEqual([sender.preview(fingerprint, 'It froze.')?.text])
  expect(opened.map(url => url.split('?')[0])).toEqual([
    'https://github.com/qodesmith/intake/issues/new',
  ])
  expect(page?.searchParams.get('title')).toContain(fingerprint)
  expect(page?.searchParams.get('body')).toContain('It froze.')
})

it('opens the new issue on the app’s own repo while the manifest names no relay', async () => {
  const fingerprint = oneProblem()
  const {sender, opened} = issueOpener(undefined)

  await sender.openIssue(fingerprint, '')

  expect(opened.map(url => new URL(url).pathname)).toEqual([
    '/qodesmith/unimatrix-zero/issues/new',
  ])
})

function sentFingerprints(count: number) {
  return Array.from({length: count}, (_, index) => ({
    issue: index + 1,
    fingerprint: `fp-${String(index).padStart(8, '0')}`,
    version: '1.2.0',
  }))
}

it('keeps the oldest sent Report while the record holds 100', async () => {
  const fingerprint = oneProblem()
  writeSent(sentFingerprints(99))

  await reports({channel: CHANNEL, fetch: filing(500)}).send(fingerprint, '')

  const kept = JSON.parse(fs.readFileSync(sentFile, 'utf8'))
  expect(kept).toHaveLength(100)
  expect(kept[0]).toMatchObject({fingerprint: 'fp-00000000'})
})

it('drops the oldest sent Report past 100, keeping the newest', async () => {
  const fingerprint = oneProblem()
  writeSent(sentFingerprints(100))

  await reports({channel: CHANNEL, fetch: filing(500)}).send(fingerprint, '')

  const kept = JSON.parse(fs.readFileSync(sentFile, 'utf8'))
  expect(kept).toHaveLength(100)
  expect(kept[0]).toMatchObject({fingerprint: 'fp-00000001'})
  expect(kept.at(-1)).toMatchObject({issue: 500, fingerprint})
})

it('reads a damaged record of sent Reports as empty, and writes it again on the next send', async () => {
  const fingerprint = oneProblem()
  fs.writeFileSync(sentFile, '[{"issue": 77, "finger')
  const sender = reports({channel: CHANNEL, fetch: filing(78)})

  expect(sender.problems()[0]?.reported).toBeNull()
  expect(await sender.send(fingerprint, '')).toMatchObject({issue: 78})
  expect(sender.problems()[0]?.reported).toBe(78)
})

it('still says it sent a Report it couldn’t record, since the issue is filed', async () => {
  const fingerprint = oneProblem()

  const sent = await reports({
    channel: CHANNEL,
    fetch: filing(78),
    sentFile: path.join(root, 'gone', 'sent-reports.json'),
  }).send(fingerprint, '')

  expect(sent).toMatchObject({status: 'sent', issue: 78})
})
