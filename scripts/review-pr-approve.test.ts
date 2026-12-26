import type {Settled} from './review-pr-findings.ts'

import {expect, it} from 'vitest'

import {chooseEvent, chooseFindings} from './review-pr-approve.ts'

function settled(title: string, problem = 'It keeps going.'): Settled {
  return {
    id: title,
    lens: 'correctness',
    path: 'a.ts',
    line: 12,
    severity: 'must-fix',
    category: 'wrong-result',
    title,
    problem,
    evidence: 'a.ts:12',
    inline: true,
    verified: true,
  }
}

function answers(...lines: string[]) {
  return async () => {
    const line = lines.shift()

    if (line === undefined) throw new Error('no answer left')

    return line
  }
}

it('posts only what was kept, with its edits', async () => {
  const chosen = await chooseFindings(
    [settled('one'), settled('two'), settled('three')],
    answers('k', 'd', 'e', '', 'It never stops.'),
    () => {}
  )

  expect(chosen.map(({title, problem}) => [title, problem])).toEqual([
    ['one', 'It keeps going.'],
    ['three', 'It never stops.'],
  ])
})

it('strips escape codes a PR could hide a line with', async () => {
  const shown: string[] = []

  await chooseFindings(
    [settled('one', 'safe\u001B[2K\u001B[1A')],
    answers('k'),
    text => shown.push(text)
  )

  expect(shown.join('')).not.toContain('\u001B')
})

it('never approves where GitHub takes only a comment', async () => {
  expect(await chooseEvent(true, answers('a', 'r', 'y'))).toBe('COMMENT')
})
