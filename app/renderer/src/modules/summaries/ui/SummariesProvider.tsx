import type {ReactNode} from 'react'

import {bridge} from '#modules/bridge/main'
import {useEffect, useState} from 'react'

import {applySummaryEvent, createSummariesStore} from '../summaries-store'
import {SummariesStoreContext} from '../summary-panel/use-summary-panel'

export function SummariesProvider({children}: {children: ReactNode}) {
  // oxlint-disable-next-line react/hook-use-state -- created once and never replaced
  const [store] = useState(createSummariesStore)

  useEffect(
    () => bridge().subscribe(event => applySummaryEvent(store, event)),
    [store]
  )

  return <SummariesStoreContext value={store}>{children}</SummariesStoreContext>
}
