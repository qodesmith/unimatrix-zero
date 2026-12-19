import type {ReportEvent, ReportState} from './machine'

import {describe, expect, it} from 'vitest'

import {initialReport, reportTransition} from './machine'

const NO_TREE = {treeId: null, chatOpen: false} as const

const CRASH = {problem: 'fp-0000abcd', description: '', ...NO_TREE} as const

const SOMETHING_ELSE = {
  problem: 'none',
  description: 'It froze',
  ...NO_TREE,
} as const

const pressed = {type: 'sendPressed', request: CRASH} as const

const sentAnswer = {
  type: 'answered',
  result: {
    status: 'sent',
    issue: 123,
    link: 'https://github.com/qodesmith/unimatrix-zero/issues/123',
  },
} as const

const beforeAnswer = {
  type: 'answered',
  result: {status: 'reported-before', issue: 99},
} as const

const refusedAnswer = {
  type: 'answered',
  result: {status: 'not-sent', reason: 'refused'},
} as const

const offlineAnswer = {
  type: 'answered',
  result: {status: 'not-sent', reason: 'offline'},
} as const

const refused = {
  type: 'refused',
  error: 'Main couldn’t build the report.',
} as const

const copied = {type: 'copied'} as const

const ALL_EVENTS: ReportEvent[] = [
  pressed,
  sentAnswer,
  beforeAnswer,
  refusedAnswer,
  refused,
  copied,
]

const editing = initialReport

const sending = {status: 'sending', request: CRASH} satisfies ReportState

const sent = {
  status: 'sent',
  issue: 123,
  link: 'https://github.com/qodesmith/unimatrix-zero/issues/123',
} satisfies ReportState

const reportedBefore = {
  status: 'reported-before',
  issue: 99,
} satisfies ReportState

const notSent = {
  status: 'not-sent',
  request: CRASH,
  reason: 'refused',
  copied: false,
  refusal: null,
} satisfies ReportState

function after(state: ReportState, events: ReportEvent[]) {
  return events.map(event => reportTransition(state, event))
}

describe('editing', () => {
  it('starts sending what the user picked and wrote', () => {
    expect(reportTransition(editing, pressed)).toEqual(sending)
    expect(
      reportTransition(editing, {type: 'sendPressed', request: SOMETHING_ELSE})
    ).toEqual({status: 'sending', request: SOMETHING_ELSE})
  })

  it('won’t send Something else with nothing written', () => {
    const empty = {
      type: 'sendPressed',
      request: {problem: 'none', description: '  ', ...NO_TREE},
    } as const

    expect(reportTransition(editing, empty)).toBe(editing)
  })

  it('ignores answers, refusals and copies', () => {
    for (const next of after(editing, [
      sentAnswer,
      beforeAnswer,
      refusedAnswer,
      refused,
      copied,
    ])) {
      expect(next).toBe(editing)
    }
  })
})

describe('sending', () => {
  it('says the issue it was sent as', () => {
    expect(reportTransition(sending, sentAnswer)).toEqual(sent)
  })

  it('says it was reported before', () => {
    expect(reportTransition(sending, beforeAnswer)).toEqual(reportedBefore)
  })

  it('keeps the Report when it couldn’t be sent, and why', () => {
    expect(reportTransition(sending, refusedAnswer)).toEqual(notSent)
    expect(reportTransition(sending, offlineAnswer)).toEqual({
      ...notSent,
      reason: 'offline',
    })
  })

  it('goes back to editing with main’s words when main refuses', () => {
    expect(reportTransition(sending, refused)).toEqual({
      status: 'editing',
      refusal: 'Main couldn’t build the report.',
    })
  })

  it('ignores another Send and a copy', () => {
    for (const next of after(sending, [pressed, copied])) {
      expect(next).toBe(sending)
    }
  })
})

describe('not sent', () => {
  it('says it copied, and drops an earlier refusal', () => {
    expect(
      reportTransition({...notSent, refusal: 'Couldn’t copy.'}, copied)
    ).toEqual({...notSent, copied: true})
  })

  it('shows main’s words when a copy is refused', () => {
    expect(reportTransition({...notSent, copied: true}, refused)).toEqual({
      ...notSent,
      refusal: 'Main couldn’t build the report.',
    })
  })

  it('ignores Send and answers', () => {
    for (const next of after(notSent, [
      pressed,
      sentAnswer,
      beforeAnswer,
      refusedAnswer,
    ])) {
      expect(next).toBe(notSent)
    }
  })

  it('takes a second copy as no change', () => {
    const done = {...notSent, copied: true}

    expect(reportTransition(done, copied)).toBe(done)
  })
})

it.each([sent, reportedBefore])('ends at %o', state => {
  for (const next of after(state, ALL_EVENTS)) {
    expect(next).toBe(state)
  }
})
