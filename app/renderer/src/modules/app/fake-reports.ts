import type {Answers} from '#modules/test-main/main'
import type {ReportProblem} from '@uz/contract/commands'

import {lacksDescription} from '@uz/contract/commands'

const MINUTE_MS = 60_000

function minutesAgo(minutes: number) {
  return new Date(Date.now() - minutes * MINUTE_MS).toISOString()
}

function problems(): ReportProblem[] {
  return [
    {
      at: minutesAgo(5),
      process: 'renderer',
      provider: null,
      fatal: true,
      errorClass: null,
      code: null,
      fingerprint: 'fp-0a1b2c3d',
      reported: null,
    },
    {
      at: minutesAgo(90),
      process: 'provider-host',
      provider: 'claude',
      fatal: false,
      errorClass: null,
      code: 'connection-lost',
      fingerprint: 'fp-4e5f6a7b',
      reported: null,
    },
  ]
}

export function fakeReports(): Answers {
  return {
    'reports.problems': () => ({ok: true, value: {problems: problems()}}),
    'reports.preview': ({problem, description}) => ({
      ok: true,
      value: {
        text: lacksDescription({problem, description})
          ? null
          : `# A Report about ${problem}\n\n## Description\n\n${description.trim() || 'None.'}\n`,
        reported: null,
      },
    }),
    'reports.send': () => ({
      ok: true,
      value: {status: 'not-sent', reason: 'off'},
    }),
    'reports.copy': () => ({ok: true, value: {}}),
  }
}
