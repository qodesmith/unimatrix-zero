import type {QueryClient} from '@tanstack/react-query'
import type {AppEvent} from '@uz/contract/events'

import {bridge} from '#modules/bridge/main'
import {useQuery, useQueryClient} from '@tanstack/react-query'
import {useEffect} from 'react'

function ownSkillsKey(treeId: string, replyId?: string | null) {
  return replyId === undefined
    ? ['own-skills', treeId]
    : ['own-skills', treeId, replyId]
}

/** A Reply that ended may have written Skills into its Working copy. */
function rescanAfter(queryClient: QueryClient, event: AppEvent) {
  if (event.type === 'RUN_FINISHED') {
    void queryClient.invalidateQueries({queryKey: ownSkillsKey(event.treeId)})
  }
}

/**
 * The Skills in the Working copy of the Thread ending at `replyId` or, when
 * null, the newest Reply's Working copy, or the Linked folder before the first
 * Reply, scanned again after each of the Tree's Replies.
 */
export function useOwnSkills(treeId: string, replyId: string | null) {
  const queryClient = useQueryClient()

  useEffect(
    () => bridge().subscribe(event => rescanAfter(queryClient, event)),
    [queryClient]
  )

  return useQuery({
    queryKey: ownSkillsKey(treeId, replyId),
    queryFn: async () => {
      const outcome = await bridge().send({
        type: 'tree.own-skills',
        treeId,
        replyId,
      })

      if (!outcome.ok) throw new Error(outcome.error.message)

      return outcome.value.skills
    },
  })
}
