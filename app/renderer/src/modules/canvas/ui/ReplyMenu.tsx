import type {Reply} from '@uz/contract/turns'

import {ExportDialog} from '#modules/exports/main'
import {useReply} from '#modules/turns/main'
import {Button} from '#shadcn/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '#shadcn/ui/dropdown-menu'
import {cn} from 'cn'
import {MoreHorizontalIcon} from 'lucide-react'
import {useState} from 'react'

/** Hidden while the Reply streams, and on a failed one. */
export function ReplyMenu({
  reply,
  className,
}: {
  reply: Reply
  className?: string
}) {
  const {status} = useReply(reply)
  const [exporting, setExporting] = useState(false)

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
    </>
  )
}
