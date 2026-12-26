import type {Reply} from '@uz/contract/turns'
import type {Ref} from 'react'

import {ReplyView, useReplyStatus} from '#modules/turns/main'
import {cn} from 'cn'
import {ChevronRightIcon} from 'lucide-react'
import {useRef} from 'react'

import {useCanvas} from '../canvas-context'
import {branchesOf, isFork} from '../tree'
import {CappedText} from './CappedText'
import {ReplyCopyButton} from './CopyButton'
import {ForkPill} from './ForkPill'
import {ReplyHeader} from './ReplyHeader'
import {ReplyMenu} from './ReplyMenu'
import {StopButton} from './StopButton'
import {SubagentsChip} from './SubagentsChip'
import {TooltipButton} from './TooltipButton'

const REPLY_COPY = 'size-6 text-muted-foreground'

export function ReplyBody({reply}: {reply: Reply}) {
  const {index, limitTurnHeight, expandedTurnIds, toggleExpanded} = useCanvas()
  const status = useReplyStatus(reply)
  const bottomChatButton = useRef<HTMLButtonElement>(null)

  return (
    <>
      <ReplyHeader
        reply={reply}
        className="pt-2 pr-2 pl-3.5"
        badges={<SubagentsChip reply={reply} />}
      >
        <OpenChatButton replyId={reply.id} />
      </ReplyHeader>
      <CappedText
        limit={limitTurnHeight}
        maxHeightClass="max-h-72"
        expanded={expandedTurnIds.has(reply.id)}
        onToggle={() => toggleExpanded(reply.id)}
        streaming={status === 'streaming'}
        trailing={
          <>
            {isFork(index, reply.id) && (
              <ForkPill
                replyId={reply.id}
                branches={branchesOf(index, reply.id).length}
              />
            )}
            {status === 'streaming' && (
              <StopButton
                treeId={reply.treeId}
                replyId={reply.id}
                className="size-6 text-muted-foreground"
                onGoneWithFocus={() =>
                  bottomChatButton.current?.focus({preventScroll: true})
                }
              />
            )}
            <ReplyCopyButton reply={reply} className={REPLY_COPY} />
            <ReplyMenu reply={reply} className={REPLY_COPY} />
            <OpenChatButton ref={bottomChatButton} replyId={reply.id} />
          </>
        }
        className="isolate px-3.5 py-2"
      >
        <ReplyView reply={reply} writtenBy={false} subagentsBlock="hidden" />
      </CappedText>
    </>
  )
}

function OpenChatButton({
  replyId,
  className,
  ref,
}: {
  replyId: string
  className?: string
  ref?: Ref<HTMLButtonElement>
}) {
  const {openChat} = useCanvas()

  return (
    <TooltipButton
      ref={ref}
      label="Open in Chat mode"
      className={cn('size-6 text-muted-foreground', className)}
      onClick={() => openChat(replyId)}
    >
      <ChevronRightIcon />
    </TooltipButton>
  )
}
