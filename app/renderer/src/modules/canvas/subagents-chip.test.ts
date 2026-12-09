import type {Subagent, SubagentStatus} from '@uz/contract/turns'

import {expect, it} from 'vitest'

import {subagentsChipLabel} from './subagents-chip'

function rows(...statuses: SubagentStatus[]): Subagent[] {
  return statuses.map((status, at) => ({
    id: `s${at}`,
    parentId: null,
    toolCallId: null,
    task: null,
    model: null,
    status,
    tokens: null,
    result: null,
  }))
}

it('counts a streaming Reply’s Subagents and those still running', () => {
  expect(
    subagentsChipLabel(rows('running', 'complete', 'running'), 'streaming')
  ).toBe('3 subagents · 2 running')
})

it('counts a finished Reply’s Subagents alone, one of them singular', () => {
  expect(subagentsChipLabel(rows('complete', 'failed'), 'complete')).toBe(
    '2 subagents'
  )
  expect(subagentsChipLabel(rows('stopped'), 'stopped')).toBe('1 subagent')
})

it('shows nothing for a Reply that started no Subagents', () => {
  expect(subagentsChipLabel([], 'streaming')).toBeNull()
})
