import type {WindowReading} from '../usage'
import type {Usage} from '@uz/contract/providers'

import {useNow} from '#modules/trees/main'
import {Tooltip, TooltipContent, TooltipTrigger} from '#shadcn/ui/tooltip'
import {cn} from 'cn'

import {TEXT_TONE} from '../tones'
import {
  countdown,
  percentText,
  readingsOf,
  resetOf,
  resetText,
  standingOf,
  windowName,
} from '../usage'
import {UsageBar} from './UsageMeters'

interface WindowListProps {
  usage: Usage | null
  countdowns?: boolean
}

export function WindowList({usage, countdowns = false}: WindowListProps) {
  const now = useNow()

  if (usage === null) return null

  return (
    <div className="flex flex-col gap-1.5 text-xs">
      {usage.onCredits && (
        <p className="text-muted-foreground">On usage credits</p>
      )}
      {usage.readable && usage.windows.length === 0 && (
        <p className="text-muted-foreground">No limits reported</p>
      )}
      {readingsOf(usage, now).map(reading => (
        <WindowRow
          key={reading.window.id}
          usage={usage}
          reading={reading}
          now={now}
          countdowns={countdowns}
        />
      ))}
    </div>
  )
}

interface WindowRowProps {
  usage: Usage
  reading: WindowReading
  now: number
  countdowns: boolean
}

function WindowRow({usage, reading, now, countdowns}: WindowRowProps) {
  const {window, percent} = reading
  const {level} = standingOf(usage, percent)
  const reset = resetOf(window, now)

  const row = (
    <>
      <div className="flex items-baseline justify-between gap-2">
        <span className="truncate">{windowName(window)}</span>
        <span className={cn('tabular-nums', TEXT_TONE[level])}>
          {percentText(percent)}
        </span>
      </div>
      <UsageBar percent={percent} level={level} />
      {countdowns && reset !== null && (
        <span className="text-muted-foreground">
          Resets {resetText(reset, now)} · in {countdown(reset, now)}
        </span>
      )}
    </>
  )

  if (countdowns || reset === null) {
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
