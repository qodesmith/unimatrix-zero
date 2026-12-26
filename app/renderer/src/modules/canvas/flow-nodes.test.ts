import type {TreeIndex} from './tree'
import type {Prompt, Reply} from '@uz/contract/turns'

import {fromPartial} from '@total-typescript/shoehorn'
import {expect, it} from 'vitest'

import {layoutCanvas} from './canvas-layout'
import {createFlowNodes} from './flow-nodes'
import {indexTurns} from './tree'

const createdAt = '2026-10-19T12:00:00.000Z'

function prompt(id: string, parentReplyId: string | null) {
  return fromPartial<Prompt>({id, parentReplyId, createdAt})
}

function reply(id: string, promptId: string) {
  return fromPartial<Reply>({id, promptId, status: 'complete', createdAt})
}

function forked() {
  return indexTurns({
    prompts: [prompt('p1', null), prompt('p2', 'r1'), prompt('p3', 'r1')],
    replies: [reply('r1', 'p1'), reply('r2', 'p2'), reply('r3', 'p3')],
  })
}

function layout(index: TreeIndex) {
  return layoutCanvas(index, 'vertical', () => undefined)
}

it('keeps every box and edge a hover leaves alone, and marks the stems the Thread runs through', () => {
  const flow = createFlowNodes()
  const index = forked()
  const before = flow.nodesOf(layout(index), {}, new Set(['p1', 'r1', 'p2']))
  const edges = flow.edgesOf(layout(index), new Set(['p1', 'r1', 'p2']))
  const after = flow.nodesOf(layout(index), {}, new Set(['p1']))
  const edgesAfter = flow.edgesOf(layout(index), new Set(['p1', 'r1', 'p3']))

  expect(before.find(({id}) => id === 'r1')?.data.stem).toBe('on-thread')
  expect(after.find(({id}) => id === 'r1')?.data.stem).toBe('plain')
  expect(after.find(({id}) => id === 'r2')?.data.stem).toBe('none')
  expect(
    after.filter((node, at) => node !== before[at]).map(({id}) => id)
  ).toEqual(['r1'])
  expect(
    edgesAfter.filter((edge, at) => edge !== edges[at]).map(({id}) => id)
  ).toEqual(['r1-p2', 'r1-p3'])
})

it('keeps what a box shows when only its size or place changes', () => {
  const flow = createFlowNodes()
  const index = forked()
  const thread = new Set<string>()
  const [before] = flow.nodesOf(layout(index), {}, thread)
  const size = {width: 768, height: 200}
  const [after] = flow.nodesOf(layout(index), {p1: size}, thread)

  expect(after).not.toBe(before)
  expect(after?.measured).toBe(size)
  expect(after?.data).toBe(before?.data)
})

it('shows a Reply that changed', () => {
  const flow = createFlowNodes()
  const thread = new Set<string>()
  flow.nodesOf(layout(forked()), {}, thread)
  const index = forked()
  const after = flow.nodesOf(layout(index), {}, thread)

  const box = after.find(({id}) => id === 'r2')?.data.box

  expect(box?.kind === 'reply' && box.reply).toBe(index.replyById.get('r2'))
})
