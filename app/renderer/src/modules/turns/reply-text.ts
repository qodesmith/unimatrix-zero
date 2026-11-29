import type {ReplyPart} from '@uz/contract/turns'

export function replyText(content: ReplyPart[]) {
  return content
    .flatMap(part =>
      part.type === 'text' && part.text.trim() !== '' ? [part.text.trim()] : []
    )
    .join('\n\n')
}
