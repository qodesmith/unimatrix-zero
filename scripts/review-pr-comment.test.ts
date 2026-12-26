import type {Settled} from './review-pr-findings.ts'

import {describe, expect, it} from 'vitest'

import {reviewPayload, withoutMentions} from './review-pr-comment.ts'

function settled(fields: Partial<Settled>): Settled {
  return {
    id: 'correctness-1',
    lens: 'correctness',
    path: 'a.ts',
    line: 12,
    severity: 'must-fix',
    category: 'wrong-result',
    title: 'Stop leaves the Reply running',
    problem: 'The Reply keeps going.',
    evidence: 'a.ts:12 never awaits it.',
    inline: true,
    verified: true,
    ...fields,
  }
}

function payload(...findings: Settled[]) {
  return reviewPayload({head: 'abc', event: 'COMMENT', findings, notes: []})
}

describe('what goes to GitHub', () => {
  it('anchors a range by its last line, with its first as the start', () => {
    expect(payload(settled({endLine: 15})).comments).toEqual([
      expect.objectContaining({path: 'a.ts', start_line: 12, line: 15}),
    ])
  })

  it('puts a finding off the changed lines in the body, not in a comment', () => {
    const review = payload(settled({inline: false, line: 90}))

    expect(review.comments).toEqual([])
    expect(review.body).toContain('a.ts:90')
    expect(review.body).toContain('The Reply keeps going.')
  })
})

describe('a name after an @', () => {
  it('notifies nobody', () => {
    expect(withoutMentions('ask @octocat')).not.toContain('@octocat')
  })

  it('stays as it is in code, which people copy', () => {
    const text = 'use `@uz/contract`:\n```ts\nimport "@uz/contract"\n```'

    expect(withoutMentions(text)).toBe(text)
  })
})
