import {Tooltip, TooltipContent, TooltipTrigger} from '#shadcn/ui/tooltip'

export function NotVersionedMark() {
  return (
    <Tooltip>
      <TooltipTrigger className="shrink-0 cursor-help rounded-sm underline decoration-dotted underline-offset-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        Not versioned
      </TooltipTrigger>
      <TooltipContent>
        Outside the Tree’s files: not saved with this Reply, and every Branch
        sees the change.
      </TooltipContent>
    </Tooltip>
  )
}
