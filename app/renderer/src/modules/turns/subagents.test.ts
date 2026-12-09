import type {ReplyPart, Subagent} from '@uz/contract/turns'

import {expect, it} from 'vitest'

import {subagentRows, subagentsPlace} from './subagents'

function subagent(id: string, fields: Partial<Subagent> = {}): Subagent {
  return {
    id,
    parentId: null,
    toolCallId: null,
    task: null,
    model: null,
    status: 'running',
    tokens: null,
    result: null,
    ...fields,
  }
}

function call(toolCallId: string, toolName = 'Agent'): ReplyPart {
  return {type: 'tool-call', toolCallId, toolName, args: '', result: null}
}

it('names each Subagent by its task, or by its place in the Reply where the task is unreadable, and puts each one it started under it', () => {
  const rows = subagentRows([
    subagent('s1', {task: 'Find the bug'}),
    subagent('s2'),
    subagent('s3', {parentId: 's1'}),
    subagent('s4', {parentId: 's3', task: 'Read the log'}),
  ])

  function names(of: typeof rows): unknown[] {
    return of.map(({name, started: under}) =>
      under.length === 0 ? name : [name, names(under)]
    )
  }

  expect(names(rows)).toEqual([
    ['Find the bug', [['Subagent 3', ['Read the log']]]],
    'Subagent 2',
  ])
})

it('puts the block where the first Subagent started, in place of every call that started one', () => {
  const content: ReplyPart[] = [
    {type: 'text', text: 'Splitting the work.'},
    call('call-1'),
    call('call-2', 'Bash'),
    call('call-3'),
  ]

  expect(
    subagentsPlace(content, [
      subagent('s1', {toolCallId: 'call-3'}),
      subagent('s2', {toolCallId: 'call-1'}),
    ])
  ).toEqual({at: 1, hidden: new Set([1, 3])})
})

it('puts the block after the content when no call started a Subagent, and nowhere for a Reply without them', () => {
  const content: ReplyPart[] = [{type: 'text', text: 'Done.'}, call('call-1')]

  expect(subagentsPlace(content, [subagent('s1')])).toEqual({
    at: 2,
    hidden: new Set(),
  })
  expect(subagentsPlace(content, [])).toBeNull()
})
