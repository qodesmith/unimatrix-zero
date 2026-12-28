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

  'reports.preview': (request, {reports}) =>
    problemFound(reports.preview(request)),

  'reports.send': async (request, {reports, diagnostics, publish}) => {
    const sent = problemFound(await reports.send(request))
    publish({
      type: 'CRASH_CHANGED',
      crash: reports.aboutCrash(diagnostics.crash()),
    })

    return sent
  },

  'reports.copy': async (request, {reports}) => {
    problemFound(await reports.copy(request))

    return {}
  },
} satisfies Pick<Handlers, Extract<keyof Handlers, ReportsCommand>>
