import {Button} from '#shadcn/ui/button'
import {Tooltip, TooltipContent, TooltipTrigger} from '#shadcn/ui/tooltip'
import {ChevronLeftIcon} from 'lucide-react'

import {useCanvas} from '../canvas-context'

const LABEL = 'Open the Active Thread in Chat mode'

export function ChatRail({hidden}: {hidden: boolean}) {
  const {activeReplyId, openChat} = useCanvas()

  if (hidden || activeReplyId === null) return null

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            aria-label={LABEL}
            tabIndex={-1}
            onClick={() => openChat(activeReplyId)}
            className="group absolute inset-y-0 right-0 z-10 h-auto w-4 cursor-pointer rounded-none p-0 after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:bg-border after:transition-colors hover:bg-transparent hover:after:bg-muted-foreground active:not-aria-[haspopup]:translate-y-0 dark:hover:bg-transparent"
          />
        }
      >
        {/* Wider than the rail, the chevron would overhang the canvas and let it scroll. */}
        <span className="absolute top-1/2 left-1/2 z-10 flex size-4 -translate-1/2 items-center justify-center rounded-full border border-border bg-background text-muted-foreground transition-colors group-hover:border-muted-foreground group-hover:text-foreground">
          <ChevronLeftIcon className="size-3" />
        </span>
      </TooltipTrigger>
      <TooltipContent side="left">{LABEL}</TooltipContent>
    </Tooltip>
  )
}
