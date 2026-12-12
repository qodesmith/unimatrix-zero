import type {SummaryRunEvent, SummaryRunState} from './machine'

import {describe, expect, it} from 'vitest'

import {initialSummaryRun, summaryRunTransition} from './machine'

const stopping = {status: 'stopping'} satisfies SummaryRunState
const complete = {status: 'complete'} satisfies SummaryRunState
const stopped = {status: 'stopped'} satisfies SummaryRunState
const failed = {status: 'failed'} satisfies SummaryRunState

const ALL: SummaryRunEvent[] = [
  {type: 'stopAsked'},
  {type: 'answered'},
  {type: 'failed'},
]

describe('the Summary run machine', () => {
  describe('running', () => {
    it('is stopping once a stop is asked', () => {
      expect(
        summaryRunTransition(initialSummaryRun, {type: 'stopAsked'})
      ).toEqual(stopping)
    })

    it('is complete once answered', () => {
      expect(
        summaryRunTransition(initialSummaryRun, {type: 'answered'})
      ).toEqual(complete)
    })

    it('fails when the run fails', () => {
      expect(summaryRunTransition(initialSummaryRun, {type: 'failed'})).toEqual(
        failed
      )
    })
  })

  describe('stopping', () => {
    it('is complete when the answer arrives before the stop takes', () => {
      expect(summaryRunTransition(stopping, {type: 'answered'})).toEqual(
        complete
      )
    })

    it('is stopped when the run ends in the stop’s abort', () => {
      expect(summaryRunTransition(stopping, {type: 'failed'})).toEqual(stopped)
    })

    it('ignores a second stop', () => {
      expect(summaryRunTransition(stopping, {type: 'stopAsked'})).toBe(stopping)
    })
  })

  describe.each([complete, stopped, failed])('$status', state => {
    it('ignores every event', () => {
      for (const event of ALL) {
        expect(summaryRunTransition(state, event)).toBe(state)
      }
    })
  })
})
