import type {Reply} from '@uz/contract/turns'

import {useCopy} from '#modules/clipboard/main'
import {replyText, useReply} from '#modules/turns/main'
import {CheckIcon, CopyIcon} from 'lucide-react'

import {TooltipButton} from './TooltipButton'

interface CopyButtonProps {
  text: string
  className?: string
}

export function CopyButton({text, className}: CopyButtonProps) {
  const {copied, copy} = useCopy()

  if (text === '') return null

  return (
    <TooltipButton
      label={copied ? 'Copied' : 'Copy'}
      className={className}
      onClick={() => copy(text)}
    >
      {copied ? (
        <CheckIcon className="size-3.5" />
      ) : (
        <CopyIcon className="size-3.5" />
      )}
    </TooltipButton>
  )
}

export function ReplyCopyButton({
  reply,
  className,
}: {
  reply: Reply
  className?: string
}) {
  const {status, content} = useReply(reply)

  if (status === 'streaming') return null

  return <CopyButton text={replyText(content)} className={className} />
}
