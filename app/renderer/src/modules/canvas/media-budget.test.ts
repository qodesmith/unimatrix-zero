import type {Reply} from '@uz/contract/turns'

import {expect, it} from 'vitest'

import {fakeAttachment, fakePrompt, fakeReply} from './fake-turns'
import {mediaBudgetUseOf, pathOnlyNow, threadEndFor} from './media-budget'
import {indexTurns} from './tree'

const MIB = 1024 * 1024

function image(name: string) {
  return fakeAttachment(name, {mediaType: 'image/png', size: 9 * MIB})
}

const promptOne = fakePrompt('P1', null, {
  attachments: [
    image('first.png'),
    fakeAttachment('paper.pdf', {mediaType: 'application/pdf', size: 3 * MIB}),
  ],
})

const promptTwo = fakePrompt('P2', 'R1', {attachments: [image('second.png')]})

const promptThree = fakePrompt('P3', 'R2', {
  attachments: [image('third.png'), image('fourth.png')],
})

function mediaTree(provider: Reply['provider'], last: Partial<Reply> = {}) {
  return indexTurns({
    prompts: [promptOne, promptTwo, promptThree],
    replies: [
      fakeReply('R1', 'P1', {provider}),
      fakeReply('R2', 'P2', {provider}),
      fakeReply('R3', 'P3', {provider, ...last}),
    ],
  })
}

function replyIn(index: ReturnType<typeof mediaTree>, id: string) {
  const reply = index.replyById.get(id)

  if (!reply) throw new Error(`No Reply ${id} in the tree`)

  return reply
}

it('shows no media budget on a ChatGPT Reply, nor on a Claude Reply whose Thread has no attachments', () => {
  const chatgpt = mediaTree('chatgpt')
  expect(mediaBudgetUseOf(chatgpt, replyIn(chatgpt, 'R3'))).toBeNull()

  const bare = indexTurns({
    prompts: [fakePrompt('P9', null)],
    replies: [fakeReply('R9', 'P9')],
  })

  expect(mediaBudgetUseOf(bare, replyIn(bare, 'R9'))).toBeNull()
})

it('judges sent attachments by the Thread up to the Reply above while the Active Reply is a failed one', () => {
  const index = mediaTree('claude', {
    status: 'failed',
    failure: {code: 'connection-lost', message: 'ECONNRESET'},
  })

  expect(threadEndFor(index, 'R3', promptOne)?.id).toBe('R2')
})

it('says nothing on a sent attachment when the Thread ends in a ChatGPT Reply', () => {
  const index = mediaTree('chatgpt')

  expect(pathOnlyNow(index, replyIn(index, 'R3'), promptOne).size).toBe(0)
})
