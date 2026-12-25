import type {Finding, Raised, Verdict} from './review-pr-findings.ts'
import type {Lens} from './review-pr-lenses.ts'

import {describe, expect, it} from 'vitest'

import {checkFindings, settle} from './review-pr-findings.ts'

const FILES = [{path: 'a.ts', ranges: [{start: 10, end: 20}], deleted: false}]

const RULES = new Map([
  ['CODE_STYLE.md', 'Name code after\nthe Glossary, always.'],
])

function raise(fields: Partial<Raised>): Raised {
  return {
    path: 'a.ts',
    line: 12,
    severity: 'must-fix',
    category: 'wrong-result',
    title: 'Stop leaves the Reply running',
    problem: 'The Reply keeps going.',
    evidence: 'a.ts:12 never awaits it.',
    ...fields,
  }
}

function check(fields: Partial<Raised>, lens: Lens = 'correctness') {
  return checkFindings({
    raised: [{lens, findings: [raise(fields)]}],
    files: FILES,
    ruleText: file => RULES.get(file) ?? null,
  })
}

describe('where a finding goes', () => {
  it.each([
    ['the first changed line', 10, true],
    ['the last changed line', 20, true],
    ['the line before them', 9, false],
    ['the line after them', 21, false],
  ])('on %s, inline is right', (_, line, inline) => {
    expect(check({line}).kept[0]?.inline).toBe(inline)
  })

  it('stops at the end of the changed lines, where GitHub would refuse it', () => {
    expect(check({line: 18, endLine: 40}).kept[0]?.endLine).toBe(20)
  })
})

describe('a finding that cites a rule', () => {
  const quote = 'Name code after the Glossary'

  it('stands when the base branch holds the words, across a line break', () => {
    const {kept} = check(
      {category: 'rule-break', rule: {file: 'CODE_STYLE.md', quote}},
      'design'
    )

    expect(kept[0]?.rule?.quote).toBe(quote)
  })

  it('is dropped when it is only about a rule the base branch lacks', () => {
    const {kept, dropped} = check(
      {
        category: 'rule-break',
        rule: {file: 'CODE_STYLE.md', quote: 'Never use a semicolon'},
      },
      'design'
    )

    expect(kept).toEqual([])
    expect(dropped).toHaveLength(1)
  })

  it('loses a made-up rule and stays when the bug stands without it', () => {
    const {kept} = check({rule: {file: 'gone.md', quote: 'Always await it'}})

    expect(kept).toHaveLength(1)
    expect(kept[0]?.rule).toBeUndefined()
  })
})

function finding(id: string, fields: Partial<Finding> = {}): Finding {
  return {...raise({}), id, lens: 'correctness', inline: true, ...fields}
}

function verdict(id: string, fields: Partial<Verdict> = {}): Verdict {
  return {
    id,
    verdict: 'confirmed',
    severity: 'must-fix',
    reason: 'a.ts:12',
    ...fields,
  }
}

function keptIds(findings: Finding[], verdicts: Verdict[]) {
  return settle(findings, verdicts).kept.map(({id}) => id)
}

describe('the verdicts', () => {
  it('drop a wrong finding with the reason', () => {
    const {kept, dropped} = settle(
      [finding('a')],
      [verdict('a', {verdict: 'wrong', reason: 'a.ts:14 awaits it.'})]
    )

    expect(kept).toEqual([])
    expect(dropped[0]?.reason).toBe('a.ts:14 awaits it.')
  })

  it('keep a finding nobody checked, and mark it', () => {
    expect(settle([finding('a')], []).kept[0]?.verified).toBe(false)
  })

  it('drop a duplicate of a confirmed finding', () => {
    expect(
      keptIds(
        [finding('a'), finding('b')],
        [verdict('a'), verdict('b', {verdict: 'duplicate', duplicateOf: 'a'})]
      )
    ).toEqual(['a'])
  })

  it('keep both when each is called a duplicate of the other', () => {
    expect(
      keptIds(
        [finding('a'), finding('b')],
        [
          verdict('a', {verdict: 'duplicate', duplicateOf: 'b'}),
          verdict('b', {verdict: 'duplicate', duplicateOf: 'a'}),
        ]
      )
    ).toEqual(['a', 'b'])
  })

  it('set the severity, and put what must be fixed first', () => {
    const {kept} = settle(
      [finding('a'), finding('b', {severity: 'worth-fixing', line: 15})],
      [verdict('a', {severity: 'worth-fixing'}), verdict('b')]
    )

    expect(kept.map(({id, severity}) => [id, severity])).toEqual([
      ['b', 'must-fix'],
      ['a', 'worth-fixing'],
    ])
  })
})
