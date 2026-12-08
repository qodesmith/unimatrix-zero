import {expect, it} from 'vitest'

import {activeOf} from './deletion'
import {fakePrompt, fakeReply} from './fake-turns'
import {indexTurns} from './tree'

const prompts = [
  fakePrompt('P1', null),
  fakePrompt('P2', 'R1'),
  fakePrompt('P3', 'R1'),
  fakePrompt('P4', 'R2'),
  fakePrompt('P5', 'R2'),
]

const replies = [
  fakeReply('R1', 'P1'),
  fakeReply('R2', 'P2'),
  fakeReply('R3', 'P3'),
  fakeReply('R4', 'P4'),
  fakeReply('R5', 'P5'),
]

function without(promptId: string) {
  return indexTurns({
    prompts: prompts.filter(one => one.id !== promptId),
    replies: replies.filter(one => one.promptId !== promptId),
  })
}

function deletedFrom(promptId: string, activeBelow: boolean) {
  return {promptId, parentReplyId: 'R2', activeBelow, resizes: false}
}

it('moves the Active Thread up to the Reply a deleted Prompt answered, when it ran through the Prompt', () => {
  expect(activeOf(without('P5'), null, deletedFrom('P5', true))).toBe('R2')
  expect(activeOf(without('P4'), null, deletedFrom('P4', false))).toBe('R5')
  expect(activeOf(without('P4'), 'R3', deletedFrom('P4', false))).toBe('R3')
})
