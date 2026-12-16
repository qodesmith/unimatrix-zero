import type {ProviderId} from '@uz/contract/providers'

import {useConnections, useUsageRefresh} from '#modules/connections/main'
import {useOnline} from '#modules/online/main'
import {useNow} from '#modules/trees/main'
import {Button} from '#shadcn/ui/button'
import {Tooltip, TooltipContent, TooltipTrigger} from '#shadcn/ui/tooltip'
import {PROVIDER_NAMES} from '@uz/contract/providers'
import {cn} from 'cn'
import {RotateCwIcon} from 'lucide-react'

import {freshness} from '../usage'

/** How fresh the figure is, and ⟳ Refresh where the Provider can be read. */
export function Freshness({provider}: {provider: ProviderId}) {
  const {state} = useConnections()
  const {state: refresh, refresh: refreshUsage} = useUsageRefresh(provider)
  const online = useOnline()
  const now = useNow()
  const usage = state.usage[provider]
  const refreshFailed = refresh.status === 'failed'
  const fresh = usage && freshness(usage, {online, refreshFailed}, now)

  const line = (
    <span className={cn('truncate', fresh?.stale && 'text-warning')}>
      {fresh?.line ?? (refreshFailed ? 'Couldn’t refresh' : 'Not read yet')}
    </span>
  )

  return (
    <div className="flex min-w-0 items-center gap-0.5 text-xs text-muted-foreground">
      {refresh.status === 'failed' ? (
        <Tooltip>
          <TooltipTrigger render={line} />
          <TooltipContent>{refresh.error}</TooltipContent>
        </Tooltip>
      ) : (
        line
      )}
      {(usage?.readable ?? true) && (
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={`Refresh ${PROVIDER_NAMES[provider]} usage`}
          disabled={refresh.status === 'refreshing'}
          onClick={refreshUsage}
        >
          <RotateCwIcon
            className={cn(
              refresh.status === 'refreshing' && 'motion-safe:animate-spin'
            )}
          />
        </Button>
      )}
    </div>
  )
}
