import type {Attachment} from '@uz/contract/attachments'
import type {Settings} from '@uz/contract/settings'

import {
  ATTACHMENTS_PER_PROMPT,
  INLINE_IMAGES_PER_PROMPT_LIMIT,
  inlineImagesSize,
} from '@uz/contract/attachments'
import {formatSize} from '@uz/contract/sizes'

type KeyPress = Pick<KeyboardEvent, 'key' | 'shiftKey' | 'metaKey' | 'ctrlKey'>

export function sendsOn(sendKey: Settings['sendKey'], press: KeyPress) {
  if (press.key !== 'Enter') return false

  return sendKey === 'enter' ? !press.shiftKey : press.metaKey || press.ctrlKey
}

export function attachmentsHeldBecause(attachments: readonly Attachment[]) {
  const tooMany = attachments.length - ATTACHMENTS_PER_PROMPT

  if (tooMany > 0) {
    return `A Prompt takes at most ${ATTACHMENTS_PER_PROMPT} files; remove ${tooMany}.`
  }

  return inlineImagesSize([...attachments]) > INLINE_IMAGES_PER_PROMPT_LIMIT
    ? `A Prompt takes at most ${formatSize(INLINE_IMAGES_PER_PROMPT_LIMIT)} of images; remove some.`
    : null
}
