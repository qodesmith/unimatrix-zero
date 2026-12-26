import type {SearchFilters, SearchHit, SearchSort} from '@uz/contract/search'

import {bridge} from '#modules/bridge/main'
import {keepPreviousData, useQuery} from '@tanstack/react-query'
import {useEffect, useState} from 'react'

const TYPING_PAUSE_MS = 100

function useSettled(value: string) {
  const [settled, setSettled] = useState(value)

  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), TYPING_PAUSE_MS)

    return () => clearTimeout(timer)
  }, [value])

  return settled
}

export interface SearchState {
  hits: SearchHit[] | null
  pending: boolean
  /** The hits answer an earlier search than the one typed. */
  stale: boolean
  /** Changes when another search's hits arrive, and never while they load. */
  answeredSearch: string | null
  error: string | null
}

export function useSearch(
  typed: string,
  filters: SearchFilters,
  sort: SearchSort
): SearchState {
  const query = useSettled(typed.trim())
  const searching = typed.trim() !== ''

  const queryKey = ['search', query, filters, sort]

  const result = useQuery({
    queryKey,
    queryFn: async () => {
      const outcome = await bridge().send({
        type: 'search.trees',
        query,
        filters,
        sort,
      })

      if (!outcome.ok) throw new Error(outcome.error.message)

      return outcome.value.hits
    },
    enabled: searching && query !== '',
    placeholderData: keepPreviousData,
    retry: false,
    staleTime: 0,
    gcTime: 0,
  })

  const settled = typed.trim() === query
  const arrived = result.isSuccess && !result.isPlaceholderData

  return {
    stale: searching && !(settled && arrived),
    answeredSearch: searching && arrived ? JSON.stringify(queryKey) : null,
    hits: searching ? (result.data ?? []) : null,
    pending: searching && (result.isFetching || !settled),
    error: searching && result.isError ? result.error.message : null,
  }
}
