import type {Reply} from '@uz/contract/turns'

import {expect, it} from 'vitest'

import {NO_DRAFTS, holdsPrompt, reconcileDrafts, withDraft} from './drafts'
import {fakeAttachment, fakePrompt, fakeReply} from './fake-turns'
import {indexTurns} from './tree'

const shot = fakeAttachment('shot.png', {mediaType: 'image/png'})
const notes = fakeAttachment('notes.pdf', {mediaType: 'application/pdf'})

const promptOne = fakePrompt('P1', null)
const replyOne = fakeReply('R1', 'P1')
const promptTwo = fakePrompt('P2', 'R1', {text: 'Prompt two'})

function endingIn(
  status: Reply['status'],
  prompt = promptTwo,
  fields: Partial<Reply> = {}
) {
  return indexTurns({
    prompts: [promptOne, prompt],
    replies: [replyOne, fakeReply('R2', 'P2', {status, ...fields})],
  })
}

it('counts a draft holding only files as a Prompt', () => {
  expect(holdsPrompt({text: '', attachments: [notes], model: null})).toBe(true)
})

it('takes the failed Prompt back out of its Input once a Retry succeeds, unless the user changed it', () => {
  const failed = reconcileDrafts(NO_DRAFTS, endingIn('failed'))
  expect(failed.byInput.get('R1')?.text).toBe('Prompt two')

  const retrying = reconcileDrafts(failed, endingIn('streaming'))
  expect(retrying.byInput.get('R1')?.text).toBe('Prompt two')

  const done = reconcileDrafts(retrying, endingIn('complete'))
  expect(done.byInput.get('R1')).toBeUndefined()

  const failedAgain = reconcileDrafts(done, endingIn('failed'))
  const restored = failedAgain.byInput.get('R1')

  if (!restored) throw new Error('The failed Prompt is not back in its Input')

  const changed = withDraft(failedAgain, 'R1', {
    ...restored,
    text: 'Prompt two, reworded',
  })

  const doneAgain = reconcileDrafts(changed, endingIn('complete'))

  expect(doneAgain.byInput.get('R1')?.text).toBe('Prompt two, reworded')
})

it('takes a failed Prompt’s files back out of its Input once a Retry succeeds, unless the user removed one', () => {
  const withFiles = {...promptTwo, attachments: [shot, notes]}

  const failed = reconcileDrafts(NO_DRAFTS, endingIn('failed', withFiles))
  expect(failed.byInput.get('R1')?.attachments).toEqual([shot, notes])
  const done = reconcileDrafts(failed, endingIn('complete', withFiles))
  expect(done.byInput.get('R1')).toBeUndefined()

  const failedAgain = reconcileDrafts(done, endingIn('failed', withFiles))
  const restored = failedAgain.byInput.get('R1')

  if (!restored) throw new Error('The failed Prompt is not back in its Input')

  const removed = withDraft(failedAgain, 'R1', {
    ...restored,
    attachments: [shot],
  })

  const doneAgain = reconcileDrafts(removed, endingIn('complete', withFiles))

  expect(doneAgain.byInput.get('R1')).toMatchObject({
    text: 'Prompt two',
    attachments: [shot],
  })
})

it('takes the failed Prompt back out of its Input once another window sends in its place', () => {
  const failed = reconcileDrafts(NO_DRAFTS, endingIn('failed'))
  expect(failed.byInput.get('R1')?.text).toBe('Prompt two')

  const sentElsewhere = indexTurns({
    prompts: [promptOne, fakePrompt('P3', 'R1', {text: 'Sent elsewhere'})],
    replies: [replyOne, fakeReply('R3', 'P3', {status: 'streaming'})],
  })

  expect(
    reconcileDrafts(failed, sentElsewhere).byInput.get('R1')
  ).toBeUndefined()
})

it('puts a second failed Prompt below the first in its Input after a blank line, and takes each back out once its Retry succeeds, leaving the other', () => {
  const first = fakePrompt('P3', 'R1', {text: 'First ask'})
  const second = fakePrompt('P4', 'R1', {text: 'Second ask'})

  function asked(firstStatus: Reply['status'], secondStatus: Reply['status']) {
    return indexTurns({
      prompts: [promptOne, first, second],
      replies: [
        replyOne,
        fakeReply('R3', 'P3', {status: firstStatus}),
        fakeReply('R4', 'P4', {status: secondStatus}),
      ],
    })
  }

  const firstFailed = reconcileDrafts(NO_DRAFTS, asked('failed', 'streaming'))
  const bothFailed = reconcileDrafts(firstFailed, asked('failed', 'failed'))
  expect(bothFailed.byInput.get('R1')?.text).toBe('First ask\n\nSecond ask')

  const firstDone = reconcileDrafts(bothFailed, asked('complete', 'failed'))
  expect(firstDone.byInput.get('R1')?.text).toBe('Second ask')

  const bothDone = reconcileDrafts(firstDone, asked('complete', 'complete'))
  expect(bothDone.byInput.get('R1')).toBeUndefined()
})

it('moves the restored Prompt onto the Model a Retry with ran its Reply again on, and takes it back out once that succeeds', () => {
  const onGpt5 = {provider: 'chatgpt', model: 'gpt-5'} as const
  const failed = reconcileDrafts(NO_DRAFTS, endingIn('failed'))

  expect(failed.byInput.get('R1')?.model).toEqual({
    provider: 'claude',
    model: 'fake',
    entry: null,
  })

  const retrying = reconcileDrafts(
    failed,
    endingIn('streaming', promptTwo, onGpt5)
  )

  const failedAgain = reconcileDrafts(
    retrying,
    endingIn('failed', promptTwo, onGpt5)
  )

  expect(failedAgain.byInput.get('R1')).toEqual({
    text: 'Prompt two',
    attachments: [],
    model: {...onGpt5, entry: null},
  })

  const done = reconcileDrafts(
    failedAgain,
    endingIn('complete', promptTwo, onGpt5)
  )

  expect(done.byInput.get('R1')).toBeUndefined()
})

it('leaves the Model the user picked for the restored Prompt when a Retry with runs its Reply again elsewhere', () => {
  const failed = reconcileDrafts(NO_DRAFTS, endingIn('failed'))
  const swift = {provider: 'claude', model: 'swift', entry: 'swift'} as const

  const picked = withDraft(failed, 'R1', {
    text: 'Prompt two',
    attachments: [],
    model: swift,
  })

  const failedAgain = reconcileDrafts(
    picked,
    endingIn('failed', promptTwo, {provider: 'chatgpt', model: 'gpt-5'})
  )

  expect(failedAgain.byInput.get('R1')?.model).toEqual(swift)
})
