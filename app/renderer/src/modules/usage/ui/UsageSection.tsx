import {ProviderMark} from '#modules/connections/main'
import {PROVIDER_NAMES} from '@uz/contract/providers'

import {useUsageProviders} from '../use-usage'
import {Freshness} from './Freshness'
import {WindowList} from './WindowList'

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
              <Freshness provider={provider} />
            </div>
          </div>
          <WindowList usage={usage} />
        </section>
      ))}
    </div>
  )
}
