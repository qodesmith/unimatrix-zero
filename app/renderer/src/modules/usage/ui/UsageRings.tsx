import {ProviderMark} from '#modules/connections/main'
import {useNow} from '#modules/trees/main'
import {PROVIDER_NAMES} from '@uz/contract/providers'

import {fullestWindow, share, standingOf} from '../usage'
import {useUsageProviders} from '../use-usage'
import {UsageRing} from './UsageMeters'

/** The collapsed section's header: each Provider's fullest window. */
export function UsageRings() {
  const now = useNow()

  return (
    <div className="flex items-center gap-2">
      {useUsageProviders().map(({provider, usage}) => {
        const reading = usage && fullestWindow(usage, now)

        if (!usage || !reading) return null

        const {level, prefix} = standingOf(usage, reading.percent)

        return (
          <span key={provider} className="flex items-center gap-0.5 text-xs">
            <span aria-hidden>
              <ProviderMark provider={provider} />
            </span>
            <UsageRing
              percent={reading.percent}
              label={`${PROVIDER_NAMES[provider]}: ${prefix}${share(reading)}`}
              level={level}
            />
          </span>
        )
      })}
    </div>
  )
}
