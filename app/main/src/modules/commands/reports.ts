import type {Handlers} from './handlers'

import {NotFoundError} from './not-found'

type ReportsCommand = `reports.${string}`

function problemFound<T>(value: T | null): T {
  if (value === null) {
    throw new NotFoundError(
      'That problem is no longer in Diagnostics. Close this and open Report a problem… again.'
    )
  }

  return value
}

export const reportHandlers = {
  'reports.problems': (_command, {reports}) => ({
    problems: reports.problems(),
  }),

  'reports.preview': ({problem, description}, {reports}) =>
    problemFound(reports.preview(problem, description)),

  'reports.send': async ({problem, description}, {reports}) =>
    problemFound(await reports.send(problem, description)),

  'reports.copy': async ({problem, description}, {reports}) => {
    problemFound(await reports.copy(problem, description))

    return {}
  },

  'reports.open-issue': async ({problem, description}, {reports}) => {
    problemFound(await reports.openIssue(problem, description))

    return {}
  },
} satisfies Pick<Handlers, Extract<keyof Handlers, ReportsCommand>>
