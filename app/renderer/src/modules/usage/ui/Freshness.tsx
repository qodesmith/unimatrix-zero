import type {ProviderId} from '@uz/contract/providers'

import {
  useConnections,
  useProviderStatus,
  useUsageRefresh,
} from '#modules/connections/main'
import {useOnline} from '#modules/online/main'
import {useNow} from '#modules/trees/main'
import {Button} from '#shadcn/ui/button'
import {Tooltip, TooltipContent, TooltipTrigger} from '#shadcn/ui/tooltip'
import {PROVIDER_NAMES} from '@uz/contract/providers'
import {cn} from 'cn'
import {RotateCwIcon} from 'lucide-react'

import {freshness} from '../usage'

function refreshView(refresh: ReturnType<typeof useUsageRefresh>['state']) {
  switch (refresh.status) {
    case 'idle':
      return {refreshing: false, error: null}
    case 'refreshing':
      return {refreshing: true, error: null}
    case 'failed':
      return {refreshing: false, error: refresh.error}
    default:
      throw new Error('Unknown refresh state.')
  }
}

/**
 * How fresh the figure is, and ⟳ Refresh where the Provider can be read and
 * is signed in.
 */
export function Freshness({provider}: {provider: ProviderId}) {
  const {state} = useConnections()
  const {state: refresh, refresh: refreshUsage} = useUsageRefresh(provider)
  const online = useOnline()
  const now = useNow()
  const signedOut = useProviderStatus(provider) === 'signed-out'
  const usage = state.usage[provider]
  const {refreshing, error} = refreshView(refresh)
  const refreshFailed = error !== null
  const fresh = freshness(usage, {online, refreshFailed}, now)

  const line = (
    <span className={cn('truncate', fresh.stale && 'text-warning')}>
      {fresh.line}
    </span>
  )

  return (
    <div className="flex min-w-0 items-center gap-0.5 text-xs text-muted-foreground">
      {refreshFailed ? (
        <Tooltip>
          <TooltipTrigger render={line} />
          <TooltipContent>{error}</TooltipContent>
        </Tooltip>
      ) : (
        line
      )}
      {(usage?.readable ?? true) && !signedOut && (
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={`Refresh ${PROVIDER_NAMES[provider]} usage`}
          disabled={refreshing}
          onClick={refreshUsage}
        >
          <RotateCwIcon
            className={cn(refreshing && 'motion-safe:animate-spin')}
          />
        </Button>
      )}
    </div>
  )
}
