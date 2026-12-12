import type {SummaryPlan} from '@uz/contract/commands'

import {RE_READ_NOTE_FROM} from '#modules/turns/main'
import {expect, it} from 'vitest'

import {summaryReReadNote} from './re-read-note'

const thread = {
  kind: 'thread',
  replyId: '019b0000-0000-7000-8000-000000000001',
} as const

function readingAsText(tokens: number): SummaryPlan {
  return {
    model: {provider: 'claude', model: 'swift'},
    tokens,
    parts: 1,
    forksSession: false,
  }
}

it('says how much of the Thread another Model will re-read, from about 20k tokens and not below', () => {
  expect(summaryReReadNote(thread, readingAsText(47_600))).toBe(
    'Summarizing with another Model will re-read ~48k tokens of this conversation (uses more of your limit).'
  )
  expect(summaryReReadNote(thread, readingAsText(RE_READ_NOTE_FROM))).toBe(
    'Summarizing with another Model will re-read ~20k tokens of this conversation (uses more of your limit).'
  )
  expect(
    summaryReReadNote(thread, readingAsText(RE_READ_NOTE_FROM - 1))
  ).toBeNull()
})

it('says nothing when the Reply’s own Model reads a fork of its session', () => {
  expect(
    summaryReReadNote(thread, {...readingAsText(47_600), forksSession: true})
  ).toBeNull()
})

it('says nothing on a Tree summary, which has no session to pick up', () => {
  expect(summaryReReadNote({kind: 'tree'}, readingAsText(47_600))).toBeNull()
})
