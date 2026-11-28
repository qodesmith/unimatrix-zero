import type {LiveTest} from './live-test-selection.ts'
import type {CheckStatus} from './provider-checks-result.ts'

import {z} from 'zod'

import {TAGGED} from './live-test-selection.ts'
import {tagsIn} from './provider-dependencies.ts'

const REGEX_SYNTAX = /[$()*+.?[\\\]^{|}]/g

/**
 * Vitest matches `-t` against the titles joined by ` > `, and its JSON report
 * joins them with spaces in `fullName`.
 */
function fullNameOf(test: LiveTest, separator: ' > ' | ' ') {
  return [...test.describes, test.title].join(separator)
}

function titlePattern(picked: LiveTest[]) {
  const names = picked.map(test =>
    fullNameOf(test, ' > ').replaceAll(REGEX_SYNTAX, String.raw`\$&`)
  )

  return `^(?:${names.join('|')})$`
}

/**
 * `picked` is null for a run of every live test. Retrying a test that records
 * is safe only while its recorder uses `claimRecordings`.
 */
export function liveTestArgs(report: string, picked: LiveTest[] | null) {
  return [
    'run',
    ...(picked ? new Set(picked.map(test => test.file)) : ['.live.test.ts']),
    '--project',
    'node',
    '-t',
    picked ? titlePattern(picked) : TAGGED.source,
    '--retry',
    '1',
    '--reporter=default',
    '--reporter=json',
    `--outputFile.json=${report}`,
  ]
}

export const VitestReport = z.looseObject({
  testResults: z.array(
    z.looseObject({
      assertionResults: z.array(
        z.looseObject({
          title: z.string(),
          fullName: z.string(),
          status: z.string(),
          failureMessages: z.array(z.string()).optional(),
        })
      ),
    })
  ),
})

type Reported = z.infer<
  typeof VitestReport
>['testResults'][number]['assertionResults'][number]

function statusOf(outcomes: string[]): CheckStatus {
  if (outcomes.includes('failed')) return 'failed'

  return outcomes.length > 0 && outcomes.every(outcome => outcome === 'passed')
    ? 'passed'
    : 'not run'
}

/**
 * Vitest reports a test the run filtered out as skipped, so only a picked
 * test counts toward an id.
 */
export function liveOutcome(
  ids: string[],
  reported: Reported[],
  picked: LiveTest[] | null
) {
  const names = picked && new Set(picked.map(test => fullNameOf(test, ' ')))
  const needed = picked && new Set(picked.flatMap(test => tagsIn(test.title)))
  const tests = reported.filter(test => names?.has(test.fullName) ?? true)
  const outcomes = new Map<string, string[]>()

  for (const test of tests) {
    for (const id of tagsIn(test.title)) {
      outcomes.set(id, [...(outcomes.get(id) ?? []), test.status])
    }
  }

  return {
    checks: ids.map(id => ({
      id,
      status:
        needed && !needed.has(id)
          ? ('not needed' as const)
          : statusOf(outcomes.get(id) ?? []),
    })),
    ran: tests.flatMap(test =>
      test.status === 'passed' || test.status === 'failed'
        ? [test.fullName]
        : []
    ),
    failed: tests.some(test => test.status === 'failed'),
    retried: tests.flatMap(test =>
      test.status === 'passed' && (test.failureMessages ?? []).length > 0
        ? [test.fullName]
        : []
    ),
  }
}
