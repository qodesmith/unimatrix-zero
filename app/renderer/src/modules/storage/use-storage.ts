import type {StorageTarget} from '@uz/contract/storage'

import {bridge} from '#modules/bridge/main'
import {useQuery, useQueryClient} from '@tanstack/react-query'
import {useEffect} from 'react'

const OVERVIEW_KEY = ['storage', 'overview']

/** Asked each time it mounts, since any Reply since changes it. */
export function useStorageFigure(target: StorageTarget) {
  return useQuery({
    queryKey: ['storage', 'figure', target],
    gcTime: 0,
    retry: false,
    queryFn: async () => {
      const outcome = await bridge().send({type: 'storage.figure', target})

      if (!outcome.ok) throw new Error(outcome.error.message)

      return outcome.value.bytes
    },
  })
}

export function useStorageOverview() {
  const queryClient = useQueryClient()

  useEffect(
    () =>
      bridge().subscribe(event => {
        if (event.type === 'TREE_DELETED') {
          void queryClient.invalidateQueries({queryKey: OVERVIEW_KEY})
        }
      }),
    [queryClient]
  )

  return useQuery({
    queryKey: OVERVIEW_KEY,
    gcTime: 0,
    retry: false,
    queryFn: async () => {
      const outcome = await bridge().send({type: 'storage.overview'})

      if (!outcome.ok) throw new Error(outcome.error.message)

      return outcome.value
    },
  })
}
