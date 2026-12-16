import type {Handlers} from './handlers'

import {NotFoundError, found} from './not-found'

type SummaryCommand = `summary.${string}`

export const summaryHandlers = {
  'summary.plan': async ({treeId, target, model}, {summaries}) =>
    found(await summaries.plan({treeId, target, model})),

  'summary.start': async ({summaryId, treeId, target, model}, {summaries}) =>
    found(await summaries.start({summaryId, treeId, target, model})),

  'summary.stop': ({summaryId}, {summaries}) => {
    summaries.stop(summaryId)

    return {}
  },

  'summary.save': async ({summaryId}, {summaries}) => {
    const saved = await summaries.save(summaryId)

    if (!saved) throw new NotFoundError('That Summary was closed.')

    return saved
  },

  'summary.close': ({summaryId}, {summaries}) => {
    summaries.close(summaryId)

    return {}
  },
} satisfies Pick<Handlers, Extract<keyof Handlers, SummaryCommand>>
