import {expect, it} from 'vitest'

import {fakePrompt, fakeReply} from '../fake-turns'
import {indexTurns} from '../tree'
import {deleteOffered} from './offered'

it('offers no delete on a Prompt with a Reply streaming at or below it', () => {
  const index = indexTurns({
    prompts: [
      fakePrompt('P1', null),
      fakePrompt('P2', 'R1'),
      fakePrompt('P3', 'R1'),
      fakePrompt('P4', 'R2'),
      fakePrompt('P5', 'R2'),
    ],
    replies: [
      fakeReply('R1', 'P1'),
      fakeReply('R2', 'P2'),
      fakeReply('R3', 'P3'),
      fakeReply('R4', 'P4'),
      fakeReply('R5', 'P5', {status: 'streaming'}),
    ],
  })

  expect(deleteOffered(index, 'P3')).toBe(true)
  expect(deleteOffered(index, 'P4')).toBe(true)
  expect(deleteOffered(index, 'P2')).toBe(false)
  expect(deleteOffered(index, 'P5')).toBe(false)
})
