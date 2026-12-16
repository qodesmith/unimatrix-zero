import type {ProviderId} from '@uz/contract/providers'

import {useConnections} from '#modules/connections/main'
import {useNow} from '#modules/trees/main'
import {Tooltip, TooltipContent, TooltipTrigger} from '#shadcn/ui/tooltip'
import {findModel} from '@uz/contract/providers'
import {cn} from 'cn'

import {TEXT_TONE} from '../tones'
import {standingOf, summary, tightestWindow} from '../usage'
import {UsageRing} from './UsageMeters'

interface InputUsageProps {
  picked: {provider: ProviderId; model: string; name: string} | null
}

/** The window nearest its limit for the picked Model, spelled out from 80%. */
export function InputUsage({picked}: InputUsageProps) {
  const {state} = useConnections()
  const now = useNow()

  if (!picked) return null

  const usage = state.usage[picked.provider]
  const models = state.models[picked.provider]
  const name = findModel(models, picked.model)?.name ?? picked.name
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
