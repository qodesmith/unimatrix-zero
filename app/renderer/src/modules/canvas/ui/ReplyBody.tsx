import type {Reply} from '@uz/contract/turns'
import type {Ref} from 'react'

import {
  ReplyView,
  WrittenBy,
  useAwaitingAnswer,
  useReply,
} from '#modules/turns/main'
import {Badge} from '#shadcn/ui/badge'
import {cn} from 'cn'
import {ChevronRightIcon} from 'lucide-react'
import {useRef} from 'react'

import {useCanvas} from '../canvas-context'
import {mediaBudgetUseOf} from '../media-budget'
import {branchesOf, isFork, previousReply} from '../tree'
import {CappedText} from './CappedText'
import {ContextMeter, ContextSize} from './ContextSize'
import {ReplyCopyButton} from './CopyButton'
import {ForkPill} from './ForkPill'
import {StopButton} from './StopButton'
import {TooltipButton} from './TooltipButton'

const REPLY_COPY = 'size-6 text-muted-foreground'

export function ReplyBody({reply}: {reply: Reply}) {
  const {
    index,
    limitTurnHeight,
    contextSizeMeter,
    expandedTurnIds,
    toggleExpanded,
  } = useCanvas()

  const {status, contextSize, contextWindow} = useReply(reply)
  const awaitingAnswer = useAwaitingAnswer(reply.id)
  const previous = previousReply(index, reply)
  const bottomChatButton = useRef<HTMLButtonElement>(null)

  return (
    <>
      <header className="flex items-center gap-1 pt-2 pr-2 pl-3.5">
        {contextSize !== null && (
          <>
            <ContextSize
              contextSize={contextSize}
              previousContextSize={previous ? previous.contextSize : 0}
              contextWindow={contextWindow}
              mediaBudgetUse={mediaBudgetUseOf(index, reply)}
            />
            {contextSizeMeter && contextWindow !== null && (
              <ContextMeter
                contextSize={contextSize}
                contextWindow={contextWindow}
                className="mx-1 w-auto flex-1 overflow-hidden rounded-full"
              />
            )}
          </>
        )}
        {awaitingAnswer && <Badge>Waiting for you</Badge>}
        <div className="ml-auto flex items-center gap-1">
          <WrittenBy reply={reply} />
          <ReplyCopyButton reply={reply} className={REPLY_COPY} />
          <OpenChatButton replyId={reply.id} />
        </div>
      </header>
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
            <OpenChatButton ref={bottomChatButton} replyId={reply.id} />
          </>
        }
        className="isolate px-3.5 py-2"
      >
        <ReplyView reply={reply} writtenBy={false} />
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
