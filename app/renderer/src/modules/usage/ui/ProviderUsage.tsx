import type {ProviderId} from '@uz/contract/providers'

import {useConnectionsState} from '#modules/connections/main'
import {useId} from 'react'

import {Freshness} from './Freshness'
import {WindowList} from './WindowList'

export function ProviderUsage({provider}: {provider: ProviderId}) {
  const usage = useConnectionsState(state => state.usage[provider])
  const headingId = useId()

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-4">
        <h3 id={headingId} className="font-medium">
          Usage
        </h3>
        <Freshness provider={provider} />
      </div>
      <WindowList usage={usage} countdowns />
    </section>
  )
}
