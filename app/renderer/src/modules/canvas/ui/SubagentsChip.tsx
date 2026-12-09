import type {Reply} from '@uz/contract/turns'

import {useReply} from '#modules/turns/main'
import {Button} from '#shadcn/ui/button'

import {useCanvas} from '../canvas-context'
import {subagentsChipLabel} from '../subagents-chip'

export function SubagentsChip({reply}: {reply: Reply}) {
  const {openSubagents} = useCanvas()
  const {status, subagents} = useReply(reply)
  const label = subagentsChipLabel(subagents, status)

  if (label === null) return null

  return (
    <Button
      variant="outline"
      size="xs"
      className="h-5 rounded-4xl font-normal text-muted-foreground"
      onClick={() => openSubagents(reply.id)}
    >
      {label}
    </Button>
  )
}
