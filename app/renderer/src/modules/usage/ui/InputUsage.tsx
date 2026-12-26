import type {ProviderId} from '@uz/contract/providers'

import {useConnectionsState} from '#modules/connections/main'
import {useNow} from '#modules/now/main'
import {Tooltip, TooltipContent, TooltipTrigger} from '#shadcn/ui/tooltip'
import {findModel} from '@uz/contract/providers'
import {cn} from 'cn'

import {TEXT_TONE} from '../tones'
import {standingOf, summary, tightestWindow} from '../usage'
import {UsageRing} from './UsageMeters'

interface InputUsageProps {
  picked: {provider: ProviderId; model: string; name: string} | null
}

export function InputUsage({picked}: InputUsageProps) {
  const now = useNow()

  const usage = useConnectionsState(state =>
    picked ? state.usage[picked.provider] : null
  )

  const name = useConnectionsState(state =>
    picked
      ? (findModel(state.models[picked.provider], picked.model)?.name ??
        picked.name)
      : ''
  )

  const reading = usage && tightestWindow(usage, name, now)

  if (!usage || !reading) return null

  const {level, prefix} = standingOf(usage, reading.percent)
  const text = prefix + summary(reading, now)

  const ring = (
    <UsageRing percent={reading.percent} label={text} level={level} />
  )

  if (level === 'ok') {
    return (
      <Tooltip>
        <TooltipTrigger render={<span className="flex px-1" />}>
          {ring}
        </TooltipTrigger>
        <TooltipContent>{text}</TooltipContent>
      </Tooltip>
    )
  }

  return (
    <span
      className={cn('flex items-center gap-1 px-1 text-xs', TEXT_TONE[level])}
    >
      {ring}
      <span aria-hidden>{text}</span>
    </span>
  )
}
