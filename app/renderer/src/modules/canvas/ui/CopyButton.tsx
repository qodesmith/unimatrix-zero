import type {Reply} from '@uz/contract/turns'

import {replyText, useReply} from '#modules/turns/main'
import {CheckIcon, CopyIcon} from 'lucide-react'
import {useEffect, useState} from 'react'

import {TooltipButton} from './TooltipButton'

const COPIED_MS = 1500

interface CopyButtonProps {
  text: string
  className?: string
}

export function CopyButton({text, className}: CopyButtonProps) {
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!copied) return undefined

    const timer = setTimeout(() => setCopied(false), COPIED_MS)

    return () => clearTimeout(timer)
  }, [copied])

  if (text === '') return null

  return (
    <TooltipButton
      label={copied ? 'Copied' : 'Copy'}
      className={className}
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => setCopied(true))
      }}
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
