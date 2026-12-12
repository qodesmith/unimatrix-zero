import type {Command} from '@uz/contract/commands'

import {bridge} from '#modules/bridge/main'
import {useQuery} from '@tanstack/react-query'

type PlanRequest = Omit<Extract<Command, {type: 'summary.plan'}>, 'type'>

/**
 * Planned again each time the dialog opens, so it counts the Turns as they are
 * now.
 */
export function useSummaryPlan(request: PlanRequest) {
  return useQuery({
    queryKey: ['summary-plan', request],
    gcTime: 0,
    retry: false,
    queryFn: async () => {
      const outcome = await bridge().send({type: 'summary.plan', ...request})

      if (!outcome.ok) throw new Error(outcome.error.message)

      return outcome.value
    },
  })
}
