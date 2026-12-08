import {expect, it} from 'vitest'

import {fakePrompt, fakeReply} from '../fake-turns'
import {indexTurns} from '../tree'
import {forkPillOf} from './fork-pill'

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

it('tells on a folded Fork’s pill that a Reply in its Branches is streaming, until it unfolds', () => {
  expect(forkPillOf(index, 'R2', 2, true)).toEqual({
    streaming: true,
    label: '2 Branches, 1 streaming',
  })
  expect(forkPillOf(index, 'R1', 2, true).label).toBe('2 Branches, 1 streaming')
  expect(forkPillOf(index, 'R2', 2, false)).toEqual({
    streaming: false,
    label: undefined,
  })
})
