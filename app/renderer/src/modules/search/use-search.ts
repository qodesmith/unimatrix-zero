import type {SearchFilters, SearchHit, SearchSort} from '@uz/contract/search'

import {bridge} from '#modules/bridge/main'
import {keepPreviousData, useQuery} from '@tanstack/react-query'
import {useEffect, useState} from 'react'

/** Waits for a pause in typing before asking main again. */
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
  /** Null while nothing is typed: the palette shows Recent. */
  hits: SearchHit[] | null
  /** Main has yet to answer for what is typed now. */
  pending: boolean
  error: string | null
}

export function useSearch(
  typed: string,
  filters: SearchFilters,
  sort: SearchSort
): SearchState {
  const query = useSettled(typed.trim())
  const searching = typed.trim() !== ''

  const result = useQuery({
    queryKey: ['search', query, filters, sort],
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
    staleTime: 0,
    gcTime: 0,
  })

  return {
    hits: searching ? (result.data ?? []) : null,
    pending: searching && (result.isFetching || typed.trim() !== query),
    error: searching && result.isError ? result.error.message : null,
  }
}
