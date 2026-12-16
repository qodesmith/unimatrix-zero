import type {ReportFor} from './problems'
import type {ReportProblem} from '@uz/contract/commands'

import {expect, it} from 'vitest'

import {
  newestFirst,
  notSentOf,
  preselected,
  problemLabel,
  sendBlocker,
} from './problems'

const NOW = Date.parse('2026-12-16T12:00:00.000Z')

function minutesAgo(minutes: number) {
  return new Date(NOW - minutes * 60_000).toISOString()
}

let fingerprints = 0

function problem(fields: Partial<ReportProblem>): ReportProblem {
  fingerprints += 1

  return {
    at: minutesAgo(5),
    process: 'main',
    provider: null,
    fatal: false,
    errorClass: null,
    code: null,
    fingerprint: `fp-${String(fingerprints).padStart(8, '0')}`,
    reported: null,
    ...fields,
  }
}

it.each<[string, Partial<ReportProblem>]>([
  ['The window crashed', {process: 'renderer', fatal: true}],
  ['Unimatrix Zero quit unexpectedly', {process: 'main', fatal: true}],
  [
    'Claude stopped working',
    {process: 'provider-host', provider: 'claude', fatal: true},
  ],
  [
    'Claude couldn’t start',
    {process: 'provider-host', provider: 'claude', code: 'program-wont-start'},
  ],
  [
    'A Reply from ChatGPT failed',
    {process: 'provider-host', provider: 'chatgpt', code: 'connection-lost'},
  ],
  [
    'Unimatrix Zero couldn’t read its own files',
    {process: 'main', code: 'own-files-unreadable'},
  ],
  ['Something went wrong in the app', {process: 'renderer'}],
  ['Something went wrong in the app', {process: 'main'}],
])('calls it “%s” when it is %o', (words, fields) => {
  expect(problemLabel(problem(fields), NOW)).toBe(`${words} · 5 minutes ago`)
})

it.each([
  [0.5, 'just now'],
  [1, '1 minute ago'],
  [59, '59 minutes ago'],
  [60, '1 hour ago'],
  [23 * 60 + 59, '23 hours ago'],
  [24 * 60, 'yesterday'],
  [48 * 60, '2 days ago'],
])('says how long ago, %s minutes as “%s”', (minutes, when) => {
  expect(problemLabel(problem({at: minutesAgo(minutes)}), NOW)).toBe(
    `Something went wrong in the app · ${when}`
  )
})

it('lists the newest problem first', () => {
  const older = problem({at: minutesAgo(30)})
  const newer = problem({at: minutesAgo(2)})
  const oldest = problem({at: minutesAgo(90)})

  expect(newestFirst([older, newer, oldest])).toEqual([newer, older, oldest])
})

const windowCrash = problem({
  process: 'renderer',
  fatal: true,
  at: minutesAgo(40),
})

const newerWindowCrash = problem({
  process: 'renderer',
  fatal: true,
  at: minutesAgo(30),
})

const windowError = problem({process: 'renderer', at: minutesAgo(1)})

const mainCrash = problem({process: 'main', fatal: true, at: minutesAgo(50)})

const claudeWontStart = problem({
  process: 'provider-host',
  provider: 'claude',
  code: 'program-wont-start',
  at: minutesAgo(60),
})

const newerClaudeHostCrash = problem({
  process: 'provider-host',
  provider: 'claude',
  fatal: true,
  at: minutesAgo(20),
})

const chatgptWontStart = problem({
  process: 'provider-host',
  provider: 'chatgpt',
  code: 'program-wont-start',
  at: minutesAgo(10),
})

const unreadable = problem({code: 'own-files-unreadable', at: minutesAgo(70)})

const PROBLEMS = [
  windowCrash,
  newerWindowCrash,
  windowError,
  mainCrash,
  claudeWontStart,
  newerClaudeHostCrash,
  chatgptWontStart,
  unreadable,
]

it.each<[string, ReportFor, ReportProblem | 'none']>([
  ['Settings picks Something else', {kind: 'something-else'}, 'none'],
  [
    'a window crash picks the newest crash of the window',
    {kind: 'crash', process: 'renderer'},
    newerWindowCrash,
  ],
  [
    'a quit picks the newest crash of the app',
    {kind: 'crash', process: 'main'},
    mainCrash,
  ],
  [
    'a program that still won’t start picks its Provider’s newest failure to start, before a newer host crash',
    {kind: 'still-wont-start', provider: 'claude'},
    claudeWontStart,
  ],
  [
    'an Archive that can’t read the app’s own files picks that problem',
    {kind: 'own-files-unreadable'},
    unreadable,
  ],
])('%s', (_, reportFor, picked) => {
  expect(preselected(PROBLEMS, reportFor)).toBe(
    picked === 'none' ? 'none' : picked.fingerprint
  )
})

it('picks the Provider’s newest host crash for a program that still won’t start when it never failed to start', () => {
  const olderHostCrash = problem({
    process: 'provider-host',
    provider: 'claude',
    fatal: true,
    at: minutesAgo(80),
  })

  expect(
    preselected([olderHostCrash, newerClaudeHostCrash, chatgptWontStart], {
      kind: 'still-wont-start',
      provider: 'claude',
    })
  ).toBe(newerClaudeHostCrash.fingerprint)
})

it('picks the newest problem when the one asked for isn’t there, and Something else when there are none', () => {
  const reportFor: ReportFor = {kind: 'crash', process: 'main'}

  expect(preselected([unreadable, windowError], reportFor)).toBe(
    windowError.fingerprint
  )
  expect(preselected([], reportFor)).toBe('none')
})

it('asks for a description only for Something else', () => {
  expect(sendBlocker({problem: 'none', description: ' \n '})).toBe(
    'Write what went wrong to send this report.'
  )
  expect(sendBlocker({problem: 'none', description: 'It froze'})).toBeNull()
  expect(
    sendBlocker({problem: windowCrash.fingerprint, description: ''})
  ).toBeNull()
})

it.each([
  ['offline', 'Couldn’t send. Copy the report to send it later.', false],
  ['refused', 'Couldn’t send the report. Try again later.', true],
  ['unreachable', 'Couldn’t send the report. Try again later.', true],
  ['off', 'Couldn’t send the report. Try again later.', true],
] as const)(
  'says what to do when the report wasn’t sent because %s: %s, and whether a GitHub issue is offered',
  (reason, words, canOpenIssue) => {
    expect(notSentOf(reason)).toEqual({words, canOpenIssue})
  }
)
