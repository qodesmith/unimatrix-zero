import type {WindowReading} from '../usage'
import type {Usage} from '@uz/contract/providers'

import {useNow} from '#modules/trees/main'
import {Tooltip, TooltipContent, TooltipTrigger} from '#shadcn/ui/tooltip'
import {cn} from 'cn'

import {TEXT_TONE} from '../tones'
import {
  countdown,
  levelOf,
  percentText,
  readingsOf,
  resetOf,
  resetText,
  windowName,
} from '../usage'
import {UsageBar} from './UsageMeters'

interface WindowListProps {
  usage: Usage | null
  /**
   * Settings spells out each reset with a countdown; the sidebar shows it on
   * hover.
   */
  detailed?: boolean
}

export function WindowList({usage, detailed = false}: WindowListProps) {
  const now = useNow()

  if (usage === null) return null

  return (
    <div className="flex flex-col gap-1.5 text-xs">
      {usage.onCredits && (
        <p className="text-muted-foreground">On usage credits</p>
      )}
      {usage.windows.length === 0 && (
        <p className="text-muted-foreground">No limits reported</p>
      )}
      {readingsOf(usage, now).map(reading => (
        <WindowRow
          key={reading.window.id}
          reading={reading}
          now={now}
          detailed={detailed}
        />
      ))}
    </div>
  )
}

interface WindowRowProps {
  reading: WindowReading
  now: number
  detailed: boolean
}

function WindowRow({reading, now, detailed}: WindowRowProps) {
  const {window, percent} = reading
  const reset = resetOf(window, now)

  const row = (
    <>
      <div className="flex items-baseline justify-between gap-2">
        <span className="truncate">{windowName(window)}</span>
        <span className={cn('tabular-nums', TEXT_TONE[levelOf(percent)])}>
          {percentText(percent)}
        </span>
      </div>
      <UsageBar percent={percent} />
      {detailed && reset !== null && (
        <span className="text-muted-foreground">
          Resets {resetText(reset, now)} · in {countdown(reset, now)}
        </span>
      )}
    </>
  )

  if (detailed || reset === null) {
    return <div className="flex flex-col gap-1">{row}</div>
  }

  return (
    <Tooltip>
      <TooltipTrigger render={<div className="flex flex-col gap-1" />}>
        {row}
      </TooltipTrigger>
      <TooltipContent>Resets {resetText(reset, now)}</TooltipContent>
    </Tooltip>
  )
}
