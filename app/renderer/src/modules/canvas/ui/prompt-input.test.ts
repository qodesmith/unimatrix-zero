import type {Attachment} from '@uz/contract/attachments'

import {INLINE_IMAGE_SIZE_LIMIT} from '@uz/contract/attachments'
import {expect, it} from 'vitest'

import {attachmentsHeldBecause, sendsOn} from './prompt-input'

const press = {key: 'Enter', shiftKey: false, metaKey: false, ctrlKey: false}

it.each([
  ['Meta', {metaKey: true}],
  ['Control', {ctrlKey: true}],
])(
  'breaks a line on Enter and sends on %s+Enter when the send key Setting says so',
  (_, held) => {
    expect(sendsOn('mod-enter', press)).toBe(false)
    expect(sendsOn('mod-enter', {...press, ...held})).toBe(true)
  }
)

function image(at: number): Attachment {
  return {
    id: `${at}.png`,
    name: `${at}.png`,
    mediaType: 'image/png',
    size: 50 * 1024 * 1024,
    shrunkSize: INLINE_IMAGE_SIZE_LIMIT,
    folderPath: null,
    missing: false,
    extraction: null,
  }
}

it('holds Send, saying why, while the Input’s images come to more than a Prompt takes inline', () => {
  const nine = Array.from({length: 9}, (_, at) => image(at))

  expect(attachmentsHeldBecause(nine)).toBe(
    'A Prompt takes at most 80 MiB of images; remove some.'
  )
  expect(attachmentsHeldBecause(nine.slice(1))).toBeNull()
})
