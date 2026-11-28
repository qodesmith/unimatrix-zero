import {describe, expect, it} from 'vitest'

import {liveOutcome, liveTestArgs} from './provider-checks-live.ts'

describe('the live run of provider-checks', () => {
  const args = liveTestArgs('/tmp/report.json', null)

  it('takes each live check and each test that records, tagged with an id or not, and skips an untagged test', () => {
    const tagged = new RegExp(args[args.indexOf('-t') + 1] ?? '^$')

    expect(
      [
        'a live Claude [dep:prompt-uuid] stores it',
        'a live Claude [records] compacts',
        'a live Claude [records] [dep:claude-sandbox] asks',
        'a live Claude [dep:claude-sandbox] [records] asks',
        'a live Claude forgets a failed Prompt',
      ].filter(name => tagged.test(name))
    ).toEqual([
      'a live Claude [dep:prompt-uuid] stores it',
      'a live Claude [records] compacts',
      'a live Claude [records] [dep:claude-sandbox] asks',
      'a live Claude [dep:claude-sandbox] [records] asks',
    ])
  })

  it('runs only the files and the titles of the tests picked, read as plain text, when given them', () => {
    const picked = liveTestArgs('/tmp/report.json', [
      {file: 'a/claude.live.test.ts', title: '[dep:a] asks (once)', code: ''},
      {file: 'a/claude.live.test.ts', title: '[records] stops', code: ''},
    ])

    const named = new RegExp(picked[picked.indexOf('-t') + 1] ?? '^$')

    expect(picked.slice(0, picked.indexOf('--project'))).toEqual([
      'run',
      'a/claude.live.test.ts',
    ])
    expect(
      [
        'a live Claude [dep:a] asks (once)',
        'a live Claude [records] stops',
        'a live Claude [dep:b] asks twice',
        'a live Claude [records] continues',
        'a live Claude [records] stops and resumes',
      ].filter(name => named.test(name))
    ).toEqual([
      'a live Claude [dep:a] asks (once)',
      'a live Claude [records] stops',
    ])
  })

  it('runs a failed test once more', () => {
    expect(args.slice(args.indexOf('--retry')).slice(0, 2)).toEqual([
      '--retry',
      '1',
    ])
  })
})

describe('the outcome of the live tests', () => {
  const tests = [
    {title: '[dep:steady] [dep:shared] a', status: 'passed'},
    {
      title: '[dep:flaky] b',
      status: 'passed',
      failureMessages: ['AssertionError: the first try'],
    },
    {title: '[dep:shared] c', status: 'failed', failureMessages: ['no']},
    {title: '[dep:skipped] d', status: 'skipped'},
  ]

  it('gives each id the worst status of the tests tagged with it, and not run to one no test ran for', () => {
    expect(
      liveOutcome(
        ['steady', 'flaky', 'shared', 'skipped', 'untagged'],
        tests,
        null
      ).checks
    ).toEqual([
      {id: 'steady', status: 'passed'},
      {id: 'flaky', status: 'passed'},
      {id: 'shared', status: 'failed'},
      {id: 'skipped', status: 'not run'},
      {id: 'untagged', status: 'not run'},
    ])
  })

  it('with tests picked, gives an id the status of the picked tests alone, counts an id none carries as not needed, and names the picked tests that ran', () => {
    const picked = [
      {file: 'a.live.test.ts', title: '[dep:steady] [dep:shared] a', code: ''},
      {file: 'a.live.test.ts', title: '[dep:skipped] d', code: ''},
    ]

    const filtered = tests.map(test =>
      test.title === picked[0]?.title ? test : {...test, status: 'skipped'}
    )

    expect(
      liveOutcome(['steady', 'shared', 'flaky', 'skipped'], filtered, picked)
    ).toMatchObject({
      checks: [
        {id: 'steady', status: 'passed'},
        {id: 'shared', status: 'passed'},
        {id: 'flaky', status: 'not needed'},
        {id: 'skipped', status: 'not run'},
      ],
      ran: ['[dep:steady] [dep:shared] a'],
    })
    expect(liveOutcome([], tests, null).ran).toEqual([
      '[dep:steady] [dep:shared] a',
      '[dep:flaky] b',
      '[dep:shared] c',
    ])
  })

  it('names the tests that passed only on a retry, and fails only with a failed test', () => {
    expect(liveOutcome([], tests, null)).toMatchObject({
      retried: ['[dep:flaky] b'],
      failed: true,
    })
    expect(liveOutcome([], tests.slice(0, 2), null).failed).toBe(false)
  })
})
