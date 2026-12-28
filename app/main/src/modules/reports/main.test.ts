import type {ReportsDeps} from './main'
import type {DiagnosticEntry} from '@uz/contract/diagnostics'
import type {ReportsChannel} from '@uz/contract/manifest'
import type {ReportSettings, ReportTree} from '@uz/contract/reports'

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
    settings: 'not-recorded',
    tree: 'not-recorded',
    ...fields,
  }
}

const SETTINGS_NOW: ReportSettings = {
  canvasOrientation: 'vertical',
  theme: 'hearth',
  themeMode: 'system',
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
    shellGeneration: null,
    reader: {settings: () => SETTINGS_NOW, tree: () => null},
    vendorVersion: provider => (provider === 'claude' ? '2.1.307' : '0.163.0'),
    channel: () => undefined,
    fixed: () => [],
    fetch: async () => {
      throw new Error('No relay in this test.')
    },
    isOnline: () => true,
    now: () => new Date('2026-12-02T09:00:00.000Z'),
    newId: () => crypto.randomUUID(),
    clipboard: {writeText: async () => undefined},
    lastCommand: () => null,
    sentFile,
    ...overrides,
  })
}

const OPEN_TREE: ReportTree = {
  depth: 2,
  turns: 2,
  forks: 0,
  chatOpen: false,
  linkedFolder: false,
  permissionMode: 'full-access',
  skillsOn: 0,
  mcpServersOn: 0,
  pluginsOn: 0,
}

function request(problem: string, description: string) {
  return {problem, description, treeId: null, chatOpen: false}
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

const SETTINGS_THEN: ReportSettings = {
  canvasOrientation: 'horizontal',
  theme: 'custom',
  themeMode: 'dark',
}

const TREE_THEN: ReportTree = {
  ...OPEN_TREE,
  depth: 9,
  turns: 12,
  chatOpen: null,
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
      settings: SETTINGS_THEN,
      tree: TREE_THEN,
    }),
  ]

  const [problem] = reports().problems()

  return problem?.fingerprint ?? ''
}

it('posts to the relay, on Send, the exact Report the preview showed, with the entry’s error, its Provider’s program version, what the user was doing, the shell generation and the Settings and Tree recorded with it, and links the issue', async () => {
  const fingerprint = oneProblem()
  const treeId = crypto.randomUUID()

  let ids = 0

  const sender = reports({
    channel: () => CHANNEL,
    fetch: filing(123),
    newId: () => `0000000${(ids += 1)}-0000-4000-8000-000000000000`,
    shellGeneration: 3,
    reader: {
      settings: () => SETTINGS_NOW,
      tree: (_id, chatOpen) => ({...OPEN_TREE, chatOpen}),
    },
  })

  const froze = {
    problem: fingerprint,
    description: '  It froze.\r\n',
    treeId,
    chatOpen: true,
  }

  const preview = sender.preview(froze)
  const sent = await sender.send(froze)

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
    shellGeneration: 3,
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
    settings: SETTINGS_THEN,
    tree: TREE_THEN,
  })
  expect(preview?.text).toBe(reportText(postedReport()))
})

it('sends a problem with no Tree recorded as not recorded, whatever Tree is open now, and takes the newest entry’s shape', async () => {
  const problem = oneProblem()

  entries.push(
    entry('2026-12-01T11:00:00.000Z', {
      process: 'provider-host',
      provider: 'claude',
      errorClass: null,
      code: 'disk-full',
      frames: [],
      settings: {...SETTINGS_THEN, themeMode: 'light'},
    })
  )

  const sender = reports({
    channel: () => CHANNEL,
    fetch: filing(123),
    reader: {settings: () => SETTINGS_NOW, tree: () => OPEN_TREE},
  })

  await sender.send({
    problem,
    description: '',
    treeId: crypto.randomUUID(),
    chatOpen: true,
  })

  expect(postedReport()).toMatchObject({
    settings: {...SETTINGS_THEN, themeMode: 'light'},
    tree: 'not-recorded',
  })
})

it('makes a new id for the next Report once a send succeeds, and keeps it through a failed one', async () => {
  const fingerprint = oneProblem()

  let ids = 0
  let refuse = true

  const sender = reports({
    channel: () => CHANNEL,
    fetch: relayAnswering(async () =>
      refuse ? new Response(null, {status: 429}) : Response.json({issue: 9})
    ),
    newId: () => `0000000${(ids += 1)}-0000-4000-8000-000000000000`,
  })

  await sender.send(request('none', 'First'))
  refuse = false
  await sender.send(request('none', 'First'))
  await sender.send(request(fingerprint, ''))

  expect(posted.map((_, index) => postedReport(index).id)).toEqual([
    '00000001-0000-4000-8000-000000000000',
    '00000001-0000-4000-8000-000000000000',
    '00000002-0000-4000-8000-000000000000',
  ])
})

it('makes a new id for a different Report, even when the first was only copied', async () => {
  let ids = 0

  const sender = reports({
    channel: () => CHANNEL,
    fetch: filing(9),
    newId: () => `0000000${(ids += 1)}-0000-4000-8000-000000000000`,
  })

  await sender.copy(request('none', 'First'))
  await sender.send(request('none', 'Second'))

  expect(postedReport().id).toBe('00000002-0000-4000-8000-000000000000')
})

it('links no issue while the manifest says issues can’t be opened', async () => {
  const fingerprint = oneProblem()

  const sent = await reports({
    channel: () => ({...CHANNEL, issuesOpen: false}),
    fetch: filing(123),
  }).send(request(fingerprint, ''))

  expect(sent).toEqual({status: 'sent', issue: 123, link: null})
})

it('sends a problem once per version, saying which issue it went to, even after the app opens again', async () => {
  const fingerprint = oneProblem()
  const first = reports({channel: () => CHANNEL, fetch: filing(77)})
  await first.send(request(fingerprint, ''))

  const again = await first.send(request(fingerprint, 'Still broken.'))
  const relaunched = reports({channel: () => CHANNEL, fetch: filing(78)})

  expect(again).toEqual({status: 'reported-before', issue: 77})
  expect(await relaunched.send(request(fingerprint, ''))).toEqual({
    status: 'reported-before',
    issue: 77,
  })
  expect(relaunched.preview(request(fingerprint, ''))?.reported).toBe(77)
  expect(posted).toHaveLength(1)
})

it('sends again a problem reported from another version', async () => {
  const fingerprint = oneProblem()
  writeSent([{issue: 77, fingerprint, version: '1.1.0'}])

  const sent = await reports({channel: () => CHANNEL, fetch: filing(78)}).send(
    request(fingerprint, '')
  )

  expect(sent).toMatchObject({status: 'sent', issue: 78})
})

it('sends nothing offline', async () => {
  const fingerprint = oneProblem()

  const sent = await reports({
    channel: () => CHANNEL,
    fetch: filing(1),
    isOnline: () => false,
  }).send(request(fingerprint, ''))

  expect(sent).toEqual({status: 'not-sent', reason: 'offline'})
  expect(posted).toEqual([])
})

it('sends nothing while the manifest names no relay', async () => {
  const fingerprint = oneProblem()

  const sent = await reports({fetch: filing(1)}).send(request(fingerprint, ''))

  expect(sent).toEqual({status: 'not-sent', reason: 'off'})
  expect(posted).toEqual([])
})

it('counts a relay’s 429 as refused', async () => {
  const fingerprint = oneProblem()

  const sent = await reports({
    channel: () => CHANNEL,
    fetch: relayAnswering(async () => new Response(null, {status: 429})),
  }).send(request(fingerprint, ''))

  expect(sent).toEqual({status: 'not-sent', reason: 'refused'})
})

it('counts an answer with no issue number as refused', async () => {
  const fingerprint = oneProblem()

  const sent = await reports({
    channel: () => CHANNEL,
    fetch: relayAnswering(async () => new Response('<html>Hello</html>')),
  }).send(request(fingerprint, ''))

  expect(sent).toEqual({status: 'not-sent', reason: 'refused'})
})

it('counts a relay it can’t reach as unreachable', async () => {
  const fingerprint = oneProblem()

  const sent = await reports({
    channel: () => CHANNEL,
    fetch: relayAnswering(async () => {
      throw new TypeError('fetch failed')
    }),
  }).send(request(fingerprint, ''))

  expect(sent).toEqual({status: 'not-sent', reason: 'unreachable'})
})

it('stops waiting for a relay that never answers, and counts it unreachable', async () => {
  const fingerprint = oneProblem()

  const sent = await reports({
    channel: () => CHANNEL,
    relayTimeoutMs: 1,
    fetch: async (_url, {signal}) =>
      new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason))
      }),
  }).send(request(fingerprint, ''))

  expect(sent).toEqual({status: 'not-sent', reason: 'unreachable'})
})

it('makes a Report with no problem from what the user wrote and their last command, and shows no text until they write something', async () => {
  const sender = reports({
    channel: () => CHANNEL,
    fetch: filing(4),
    lastCommand: () => 'settings.update',
  })

  const empty = sender.preview(request('none', ' \n '))
  await sender.send(request('none', 'The sidebar is too narrow.'))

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
  const sender = reports({channel: () => CHANNEL, fetch: filing(4)})

  await sender.send(request(problem?.fingerprint ?? '', ''))

  expect(postedReport()).toMatchObject({
    group: 'idle-or-background',
    lastCommand: null,
  })
})

it('makes no Report of a problem gone from Diagnostics', async () => {
  const fingerprint = oneProblem()
  entries = []
  const sender = reports({channel: () => CHANNEL, fetch: filing(4)})

  expect(sender.preview(request(fingerprint, ''))).toBeNull()
  expect(await sender.send(request(fingerprint, ''))).toBeNull()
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

  await sender.copy(request(fingerprint, 'It froze.'))

  expect(copied).toEqual([
    sender.preview(request(fingerprint, 'It froze.'))?.text,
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

  await reports({channel: () => CHANNEL, fetch: filing(500)}).send(
    request(fingerprint, '')
  )

  const kept = JSON.parse(fs.readFileSync(sentFile, 'utf8'))
  expect(kept).toHaveLength(100)
  expect(kept[0]).toMatchObject({fingerprint: 'fp-00000000'})
})

it('drops the oldest sent Report past 100, keeping the newest', async () => {
  const fingerprint = oneProblem()
  writeSent(sentFingerprints(100))

  await reports({channel: () => CHANNEL, fetch: filing(500)}).send(
    request(fingerprint, '')
  )

  const kept = JSON.parse(fs.readFileSync(sentFile, 'utf8'))
  expect(kept).toHaveLength(100)
  expect(kept[0]).toMatchObject({fingerprint: 'fp-00000001'})
  expect(kept.at(-1)).toMatchObject({issue: 500, fingerprint})
})

it('reads a damaged record of sent Reports as empty, and writes it again on the next send', async () => {
  const fingerprint = oneProblem()
  fs.writeFileSync(sentFile, '[{"issue": 77, "finger')
  const sender = reports({channel: () => CHANNEL, fetch: filing(78)})

  expect(sender.problems()[0]?.reported).toBeNull()
  expect(await sender.send(request(fingerprint, ''))).toMatchObject({issue: 78})
  expect(sender.problems()[0]?.reported).toBe(78)
})

it('still says it sent a Report it couldn’t record, since the issue is filed', async () => {
  const fingerprint = oneProblem()

  const sent = await reports({
    channel: () => CHANNEL,
    fetch: filing(78),
    sentFile: path.join(root, 'gone', 'sent-reports.json'),
  }).send(request(fingerprint, ''))

  expect(sent).toMatchObject({status: 'sent', issue: 78})
})

it('names the sent Reports a version fixes: by issue, duplicate or fingerprint, never one sent from that version or fixed later', () => {
  writeSent([
    {issue: 1, fingerprint: 'fp-00000001', version: '1.1.0'},
    {issue: 2, fingerprint: 'fp-00000002', version: '1.1.0'},
    {issue: 3, fingerprint: 'fp-00000003', version: '1.1.0'},
    {issue: 4, fingerprint: 'fp-00000004', version: '1.2.0'},
    {issue: 5, fingerprint: 'fp-00000005', version: '1.1.0'},
    {issue: 6, fingerprint: 'fp-00000006', version: '1.1.0'},
  ])

  const updated = reports({
    fixed: () => [
      {issue: 1, version: '1.2.0', fingerprints: [], duplicates: [2]},
      {
        issue: 90,
        version: '1.2.0',
        fingerprints: ['fp-00000003', 'fp-00000004'],
        duplicates: [],
      },
      {issue: 5, version: '1.3.0', fingerprints: [], duplicates: []},
    ],
  })

  expect(updated.fixed()).toEqual([1, 2, 3])

  updated.forget([1, 2, 3])
  expect(updated.fixed()).toEqual([])
  expect(
    updated.aboutCrash({process: 'main', fingerprint: 'fp-00000004'})?.reported
  ).toBe(4)
})

function fixedAt(version: string) {
  return () => [
    {issue: 7, version, fingerprints: ['fp-00000007'], duplicates: []},
  ]
}

it('says a crash was reported from this version, and which newer version fixes it', () => {
  writeSent([{issue: 7, fingerprint: 'fp-00000007', version: '1.2.0'}])
  const crash = {process: 'main', fingerprint: 'fp-00000007'} as const

  expect(reports({fixed: fixedAt('1.3.0')}).aboutCrash(crash)).toEqual({
    process: 'main',
    reported: 7,
    fixedIn: '1.3.0',
  })
  expect(
    reports({fixed: fixedAt('1.2.0')}).aboutCrash(crash)?.fixedIn
  ).toBeNull()
})

it('tells of a fix for a Report sent with no error, by its issue', async () => {
  const updated = reports({
    channel: () => CHANNEL,
    fetch: filing(80),
    fixed: () => [
      {issue: 80, version: '1.2.0', fingerprints: [], duplicates: []},
    ],
    about: {
      appVersion: '1.1.0',
      electronVersion: '45.4.1',
      platform: 'darwin',
      arch: 'arm64',
    },
  })

  await updated.send(request('none', 'The sidebar is empty'))

  expect(updated.fixed()).toEqual([])
  expect(
    reports({
      fixed: () => [
        {issue: 80, version: '1.2.0', fingerprints: [], duplicates: []},
      ],
    }).fixed()
  ).toEqual([80])
})
