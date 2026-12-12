import type {Prompt, Reply} from '@uz/contract/turns'

import {outlineTree, threadTurns} from '#modules/exports/main'
import {fromPartial} from '@total-typescript/shoehorn'
import {describe, expect, test} from 'vitest'

import {planThread, planTree} from './plan'

const TREE = '00000000-0000-4000-8000-000000000000'

function id(n: number) {
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
}

/** A Turn's text is its marker, said `size` times. */
function said(marker: string, size: number) {
  return Array.from({length: size}, () => marker).join(' ')
}

function prompt(n: number, parent: number | null, size = 5): Prompt {
  return fromPartial({
    id: id(n),
    treeId: TREE,
    parentReplyId: parent === null ? null : id(parent),
    text: said(`T${n}`, size),
    attachments: [],
    userEdit: [],
    createdAt: `2026-12-01T10:00:${String(n).padStart(2, '0')}.000Z`,
  })
}

function reply(n: number, promptN: number, size = 5): Reply {
  return fromPartial({
    id: id(n),
    treeId: TREE,
    promptId: id(promptN),
    provider: 'claude',
    model: 'claude-opus-5',
    systemPromptId: TREE,
    status: 'complete',
    content: [{type: 'text', text: said(`T${n}`, size)}],
    contextSize: null,
    subagents: [],
    files: [],
  })
}

/**
 * T1 → T2, a Fork: Branch 1 runs T3 → T4 → T7 → T8, a Fork into 1.1 (T9 → T10)
 * and 1.2 (T11 → T12); Branch 2 is T5 → T6. The root segment is too big for
 * one part, and so is Branch 1.
 */
const source = {
  title: 'Lisbon trip',
  date: 'December 1, 2026',
  prompts: [
    prompt(1, null, 60),
    prompt(3, 2),
    prompt(5, 2),
    prompt(7, 4, 60),
    prompt(9, 8),
    prompt(11, 8),
  ],
  replies: [
    reply(2, 1, 60),
    reply(4, 3, 60),
    reply(6, 5),
    reply(8, 7),
    reply(10, 9),
    reply(12, 11),
  ],
  modelName: () => 'Claude Opus 5',
  systemPromptText: () => 'Talk like a pirate.',
}

const BUDGET = 100

function markersIn(text: string) {
  return [...new Set(text.match(/\bT\d+\b/g))]
}

describe('a Tree summary', () => {
  test('cut at Forks reads the root first, each Branch after its parent, and every Turn once', () => {
    const {parts} = planTree(outlineTree(source), BUDGET)

    expect(
      parts.map(({text, parent, depth, branch}) => ({
        turns: markersIn(text),
        parent,
        depth,
        branch,
      }))
    ).toEqual([
      {turns: ['T1'], parent: null, depth: 0, branch: null},
      {turns: ['T2'], parent: 0, depth: 0, branch: null},
      {turns: ['T3', 'T4'], parent: 1, depth: 1, branch: '1'},
      {turns: ['T7', 'T8'], parent: 2, depth: 1, branch: '1'},
      {turns: ['T9', 'T10'], parent: 3, depth: 2, branch: '1.1'},
      {turns: ['T11', 'T12'], parent: 3, depth: 2, branch: '1.2'},
      {turns: ['T5', 'T6'], parent: 1, depth: 1, branch: '2'},
    ])
    expect(parts[0]?.text).toContain('# Lisbon trip')
    expect(parts[4]?.text).toContain('### Branch 1.1')
    expect(parts.every(({text}) => Math.ceil(text.length / 4) <= BUDGET)).toBe(
      true
    )
  })

  test('that fits reads the whole outline in one part, without its System prompt', () => {
    const {parts, tokens} = planTree(outlineTree(source), 10_000)

    expect(parts).toHaveLength(1)
    expect(markersIn(parts[0]?.text ?? '')).toHaveLength(12)
    expect(parts[0]?.text).not.toContain('pirate')
    expect(tokens).toBe(Math.ceil((parts[0]?.text.length ?? 0) / 4))
  })

  test('splits a Turn too big for any part into pieces in order', () => {
    const big = {
      ...source,
      prompts: [prompt(1, null, 300)],
      replies: [reply(2, 1)],
    }

    const {parts} = planTree(outlineTree(big), BUDGET)

    expect(parts.map(({text}) => markersIn(text))).toEqual([
      ['T1'],
      ['T1'],
      ['T1', 'T2'],
    ])
    expect(
      parts.reduce((sum, {text}) => sum + text.split('T1').length - 1, 0)
    ).toBe(300)
    expect(parts.every(({text}) => Math.ceil(text.length / 4) <= BUDGET)).toBe(
      true
    )
  })
})

describe('a Thread summary', () => {
  const thread = threadTurns(source, id(12))

  test('on the Reply’s own Model reads a fork of its session in one part, whatever its size', () => {
    const fork = {
      sessionId: 'session-1',
      messageId: 'message-12',
      subagentIds: [],
    }

    expect(
      planThread({units: thread, budget: BUDGET, fork, contextSize: 48_000})
    ).toEqual({
      parts: [{text: '', parent: null, depth: 0, branch: null, fork}],
      tokens: 48_000,
      forksSession: true,
    })
  })

  test('on its own Model with no context size counts the Thread’s text', () => {
    const fork = {sessionId: 's', messageId: 'm', subagentIds: []}

    const {tokens} = planThread({
      units: thread,
      budget: 10_000,
      fork,
      contextSize: null,
    })

    expect(tokens).toBe(
      planThread({units: thread, budget: 10_000, fork: null, contextSize: null})
        .tokens
    )
  })

  test('on another Model reads the Thread as text, chunked in order at Turns', () => {
    const plan = planThread({
      units: thread,
      budget: BUDGET,
      fork: null,
      contextSize: 48_000,
    })

    expect(plan.forksSession).toBe(false)
    expect(
      plan.parts.map(({text, parent, depth}) => ({
        turns: markersIn(text),
        parent,
        depth,
      }))
    ).toEqual([
      {turns: ['T1'], parent: null, depth: 0},
      {turns: ['T2', 'T3'], parent: 0, depth: 0},
      {turns: ['T4', 'T7'], parent: 1, depth: 0},
      {turns: ['T8', 'T11', 'T12'], parent: 2, depth: 0},
    ])
    expect(plan.parts[0]?.text).toContain('# Lisbon trip')
    expect(plan.parts.every(({fork}) => fork === undefined)).toBe(true)
  })

  test('that fits on another Model reads it in one part', () => {
    const {parts} = planThread({
      units: thread,
      budget: 10_000,
      fork: null,
      contextSize: null,
    })

    expect(parts).toHaveLength(1)
    expect(markersIn(parts[0]?.text ?? '')).toEqual([
      'T1',
      'T2',
      'T3',
      'T4',
      'T7',
      'T8',
      'T11',
      'T12',
    ])
  })
})
