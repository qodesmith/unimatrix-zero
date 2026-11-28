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

  it('runs only the files and the full names of the tests picked, read as plain text, when given them', () => {
    const picked = liveTestArgs('/tmp/report.json', [
      {
        file: 'a/claude.live.test.ts',
        describes: ['a live Claude'],
        title: '[dep:a] asks (once)',
        code: '',
        outsideTests: '',
      },
      {
        file: 'a/claude.live.test.ts',
        describes: ['a live Claude', 'signed in'],
        title: '[records] stops',
        code: '',
        outsideTests: '',
      },
    ])

    const named = new RegExp(picked[picked.indexOf('-t') + 1] ?? '^$')

    expect(picked.slice(0, picked.indexOf('--project'))).toEqual([
      'run',
      'a/claude.live.test.ts',
    ])
    expect(
      [
        'a live Claude > [dep:a] asks (once)',
        'a live Claude > signed in > [records] stops',
        'a live ChatGPT > [dep:a] asks (once)',
        'a live Claude > [records] stops',
        'a live Claude > [dep:b] asks twice',
        'a live Claude > [records] continues',
        'a live Claude > signed in > [records] stops and resumes',
      ].filter(name => named.test(name))
    ).toEqual([
      'a live Claude > [dep:a] asks (once)',
      'a live Claude > signed in > [records] stops',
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
    {
      title: '[dep:steady] [dep:shared] a',
      fullName: 'A [dep:steady] [dep:shared] a',
      status: 'passed',
    },
    {
      title: '[dep:flaky] b',
      fullName: 'A [dep:flaky] b',
      status: 'passed',
      failureMessages: ['AssertionError: the first try'],
    },
    {
      title: '[dep:shared] c',
      fullName: 'A [dep:shared] c',
      status: 'failed',
      failureMessages: ['no'],
    },
    {
      title: '[dep:skipped] d',
      fullName: 'A [dep:skipped] d',
      status: 'skipped',
    },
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
      '[dep:steady] [dep:shared] a',
      '[dep:shared] c',
      '[dep:skipped] d',
    ].map(title => ({
      file: 'a.live.test.ts',
      describes: ['A'],
      title,
      code: '',
      outsideTests: '',
    }))

    const filtered = [
      ...tests.map(test =>
        test.title === '[dep:flaky] b' ? {...test, status: 'skipped'} : test
      ),
      {
        title: '[dep:steady] e',
        fullName: 'A [dep:steady] e',
        status: 'skipped',
      },
    ]

    expect(
      liveOutcome(['steady', 'shared', 'flaky', 'skipped'], filtered, picked)
    ).toMatchObject({
      checks: [
        {id: 'steady', status: 'passed'},
        {id: 'shared', status: 'failed'},
        {id: 'flaky', status: 'not needed'},
        {id: 'skipped', status: 'not run'},
      ],
      ran: ['A [dep:steady] [dep:shared] a', 'A [dep:shared] c'],
    })
  })

  it('with tests picked, leaves out a test in another `describe` that shares a picked test’s title', () => {
    const picked = [
      {
        file: 'a.live.test.ts',
        describes: ['A'],
        title: '[dep:steady] [dep:shared] a',
        code: '',
        outsideTests: '',
      },
    ]

    const twin = {
      title: '[dep:steady] [dep:shared] a',
      fullName: 'B [dep:steady] [dep:shared] a',
      status: 'failed',
    }

    expect(
      liveOutcome(['steady'], [...tests.slice(0, 1), twin], picked)
    ).toMatchObject({
      checks: [{id: 'steady', status: 'passed'}],
      ran: ['A [dep:steady] [dep:shared] a'],
      failed: false,
    })
  })

  it('names the tests that passed only on a retry, and fails only with a failed test', () => {
    expect(liveOutcome([], tests, null)).toMatchObject({
      retried: ['A [dep:flaky] b'],
      failed: true,
    })
    expect(liveOutcome([], tests.slice(0, 2), null).failed).toBe(false)
  })
})
