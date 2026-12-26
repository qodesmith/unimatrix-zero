import type {Reply} from '@uz/contract/turns'

import {ExportDialog} from '#modules/exports/main'
import {SummaryDialog, threadSummaryTitle} from '#modules/summaries/main'
import {useReplyStatus} from '#modules/turns/main'
import {Button} from '#shadcn/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '#shadcn/ui/dropdown-menu'
import {cn} from 'cn'
import {MoreHorizontalIcon} from 'lucide-react'
import {use, useState} from 'react'

import {CanvasContext} from '../canvas-context'

export function ReplyMenu({
  reply,
  className,
}: {
  reply: Reply
  className?: string
}) {
  const status = useReplyStatus(reply)
  const [exporting, setExporting] = useState(false)
  const [summarizing, setSummarizing] = useState(false)
  const prompt = use(CanvasContext)?.index.promptById.get(reply.promptId)

  if (status === 'streaming' || status === 'failed') return null

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              aria-label="Reply actions"
              className={cn('nodrag nopan', className)}
            />
          }
        >
          <MoreHorizontalIcon className="size-3.5" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto">
          <DropdownMenuItem onClick={() => setSummarizing(true)}>
            Summarize up to here…
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => setExporting(true)}>
            Export Thread…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ExportDialog
        open={exporting}
        onOpenChange={setExporting}
        treeId={reply.treeId}
        target={{kind: 'thread', replyId: reply.id}}
      />
      <SummaryDialog
        open={summarizing}
        onOpenChange={setSummarizing}
        treeId={reply.treeId}
        target={{kind: 'thread', replyId: reply.id}}
        titleOf={() => threadSummaryTitle(prompt)}
      />
    </>
  )
}
