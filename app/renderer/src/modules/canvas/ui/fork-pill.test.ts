import {expect, it} from 'vitest'

import {fakePrompt, fakeReply, indexOf} from '../fake-turns'
import {forkPillOf} from './fork-pill'

const index = indexOf(
  [
    fakePrompt('P1', null),
    fakePrompt('P2', 'R1'),
    fakePrompt('P3', 'R1'),
    fakePrompt('P4', 'R2'),
    fakePrompt('P5', 'R2'),
  ],
  [
    fakeReply('R1', 'P1'),
    fakeReply('R2', 'P2'),
    fakeReply('R3', 'P3'),
    fakeReply('R4', 'P4'),
    fakeReply('R5', 'P5', {status: 'streaming'}),
  ]
)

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
