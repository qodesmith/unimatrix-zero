import type {ProviderId, Usage} from '@uz/contract/providers'

import {ProviderMark} from '#modules/connections/main'
import {useNow} from '#modules/now/main'
import {PROVIDER_NAMES} from '@uz/contract/providers'

import {atTime, providerLimit} from '../usage'
import {useUsageProviders} from '../use-usage'
import {Freshness} from './Freshness'
import {WindowList} from './WindowList'

interface RowEndProps {
  provider: ProviderId
  usage: Usage | null
}

function RowEnd({provider, usage}: RowEndProps) {
  const now = useNow()
  const limit = providerLimit(usage, now)

  if (!limit) return <Freshness provider={provider} />

  return (
    <span className="truncate text-xs text-destructive">
      Back {atTime(limit.resetsAt, now)}
    </span>
  )
}

export function UsageSection() {
  return (
    <div className="flex flex-col gap-3 px-3 pb-2">
      {useUsageProviders().map(({provider, usage}) => (
        <section
          key={provider}
          aria-label={PROVIDER_NAMES[provider]}
          className="flex flex-col gap-1.5"
        >
          <div className="flex items-center gap-1.5 text-xs">
            <ProviderMark provider={provider} />
            <span className="font-medium">{PROVIDER_NAMES[provider]}</span>
            <div className="ml-auto min-w-0">
              <RowEnd provider={provider} usage={usage} />
            </div>
          </div>
          <WindowList usage={usage} />
        </section>
      ))}
    </div>
  )
}
