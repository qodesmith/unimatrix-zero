import type {ProviderId} from '@uz/contract/providers'

import {useConnections} from '#modules/connections/main'
import {useOnline} from '#modules/online/main'
import {useNow} from '#modules/trees/main'
import {Button} from '#shadcn/ui/button'
import {PROVIDER_NAMES} from '@uz/contract/providers'
import {cn} from 'cn'
import {RotateCwIcon} from 'lucide-react'

import {freshness} from '../usage'

/** How fresh the figure is, and ⟳ Refresh where the Provider can be read. */
export function Freshness({provider}: {provider: ProviderId}) {
  const {state, refreshUsage} = useConnections()
  const online = useOnline()
  const now = useNow()
  const usage = state.usage[provider]
  const refresh = state.refreshes[provider]
  const refreshFailed = refresh === 'failed'
  const fresh = usage && freshness(usage, {online, refreshFailed}, now)

  return (
    <div className="flex min-w-0 items-center gap-0.5 text-xs text-muted-foreground">
      <span className={cn('truncate', fresh?.stale && 'text-warning')}>
        {fresh?.line ?? (refreshFailed ? 'Couldn’t refresh' : 'Not read yet')}
      </span>
      {(usage?.readable ?? true) && (
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={`Refresh ${PROVIDER_NAMES[provider]} usage`}
          disabled={refresh === 'refreshing'}
          onClick={() => void refreshUsage(provider)}
        >
          <RotateCwIcon
            className={cn(
              refresh === 'refreshing' && 'motion-safe:animate-spin'
            )}
          />
        </Button>
      )}
    </div>
  )
}
