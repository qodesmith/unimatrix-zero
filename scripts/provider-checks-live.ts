import type {LiveTest} from './live-test-selection.ts'
import type {LiveCheckStatus} from './provider-checks-result.ts'

import {z} from 'zod'

import {TAGGED} from './live-test-selection.ts'
import {tagsIn} from './provider-dependencies.ts'

const REGEX_SYNTAX = /[$()*+.?[\\\]^{|}]/g

function named(picked: LiveTest[]) {
  return picked
    .map(test => test.title.replaceAll(REGEX_SYNTAX, String.raw`\$&`))
    .join('|')
}

/**
 * Every tagged live test, or only the ones picked. Retrying a test that
 * records is safe only while its recorder uses `claimRecordings`.
 */
export function liveTestArgs(report: string, picked: LiveTest[] | null = null) {
  return [
    'run',
    ...(picked ? new Set(picked.map(test => test.file)) : ['.live.test.ts']),
    '--project',
    'node',
    '-t',
    picked ? named(picked) : TAGGED.source,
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
          status: z.string(),
          failureMessages: z.array(z.string()).optional(),
        })
      ),
    })
  ),
})

type Ran = z.infer<
  typeof VitestReport
>['testResults'][number]['assertionResults'][number]

function statusOf(outcomes: string[]): LiveCheckStatus {
  if (outcomes.includes('failed')) return 'failed'

  return outcomes.length > 0 && outcomes.every(outcome => outcome === 'passed')
    ? 'passed'
    : 'not run'
}

/** `picked` is null for a run of every live test. */
export function liveOutcome(
  ids: string[],
  tests: Ran[],
  picked: LiveTest[] | null = null
) {
  const needed = picked && new Set(picked.flatMap(test => tagsIn(test.title)))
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
      test.status === 'passed' || test.status === 'failed' ? [test.title] : []
    ),
    failed: tests.some(test => test.status === 'failed'),
    retried: tests.flatMap(test =>
      test.status === 'passed' && (test.failureMessages ?? []).length > 0
        ? [test.title]
        : []
    ),
  }
}
