import type {Reply} from '@uz/contract/turns'
import type {ReactNode} from 'react'

import {ThreadInFolderBadge, useLinkedFolder} from '#modules/tree-files/main'
import {WrittenBy, useAwaitingAnswer, useReply} from '#modules/turns/main'
import {Badge} from '#shadcn/ui/badge'
import {cn} from 'cn'

import {useCanvas} from '../canvas-context'
import {mediaBudgetUseOf} from '../media-budget'
import {previousReply} from '../tree'
import {ContextMeter, ContextSize} from './ContextSize'
import {ReplyCopyButton} from './CopyButton'

interface ReplyHeaderProps {
  reply: Reply
  className?: string
  /** Beside the header's own badges, before the controls at its end. */
  badges?: ReactNode
  children?: ReactNode
}

/** Its Context size drawer covers the nearest positioned ancestor. */
export function ReplyHeader({
  reply,
  className,
  badges,
  children,
}: ReplyHeaderProps) {
  const {index, contextSizeMeter} = useCanvas()
  const linkedFolder = useLinkedFolder()
  const {contextSize, contextWindow} = useReply(reply)
  const awaitingAnswer = useAwaitingAnswer(reply.id)
  const previous = previousReply(index, reply)

  return (
    <header className={cn('flex items-center gap-1', className)}>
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
      {badges}
      {linkedFolder?.replyId === reply.id && (
        <ThreadInFolderBadge folder={linkedFolder.path} />
      )}
      <div className="ml-auto flex items-center gap-1">
        <WrittenBy reply={reply} />
        <ReplyCopyButton
          reply={reply}
          className="size-6 text-muted-foreground"
        />
        {children}
      </div>
    </header>
  )
}
