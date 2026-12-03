import type {StopWorkingEvent, StopWorkingState} from './machine'

import {describe, expect, it} from 'vitest'

import {initialStopWorking, stopWorkingTransition} from './machine'

const asking = {status: 'asking'} satisfies StopWorkingState
const stopping = {status: 'stopping'} satisfies StopWorkingState

const refused = {
  status: 'refused',
  error: 'The AI is writing a Reply.',
} satisfies StopWorkingState

// @ts-expect-error only a refusal holds an error
void ({status: 'stopping', error: 'Gone'} satisfies StopWorkingState)

const ALL: StopWorkingEvent[] = [
  {type: 'asked'},
  {type: 'canceled'},
  {type: 'confirmed'},
  {type: 'refused', error: 'Not now'},
]

function except(...types: StopWorkingEvent['type'][]) {
  return ALL.filter(event => !types.includes(event.type))
}

describe('the stop working in a folder machine', () => {
  describe('idle', () => {
    it('asks', () => {
      expect(
        stopWorkingTransition(initialStopWorking, {type: 'asked'})
      ).toEqual(asking)
    })

    it('ignores every event but asked', () => {
      for (const event of except('asked')) {
        expect(stopWorkingTransition(initialStopWorking, event)).toBe(
          initialStopWorking
        )
      }
    })
  })

  describe('asking', () => {
    it('goes back to idle when canceled, and stops once confirmed', () => {
      expect(stopWorkingTransition(asking, {type: 'canceled'})).toBe(
        initialStopWorking
      )
      expect(stopWorkingTransition(asking, {type: 'confirmed'})).toEqual(
        stopping
      )
    })

    it('ignores being asked again and a refusal', () => {
      for (const event of except('canceled', 'confirmed')) {
        expect(stopWorkingTransition(asking, event)).toBe(asking)
      }
    })
  })

  describe('stopping', () => {
    it('holds main’s refusal', () => {
      expect(
        stopWorkingTransition(stopping, {
          type: 'refused',
          error: 'The AI is writing a Reply.',
        })
      ).toEqual(refused)
    })

    it('ignores asking, canceling and confirming again while it stops', () => {
      for (const event of except('refused')) {
        expect(stopWorkingTransition(stopping, event)).toBe(stopping)
      }
    })
  })

  describe('refused', () => {
    it('goes back to idle when canceled, and stops again once confirmed', () => {
      expect(stopWorkingTransition(refused, {type: 'canceled'})).toBe(
        initialStopWorking
      )
      expect(stopWorkingTransition(refused, {type: 'confirmed'})).toEqual(
        stopping
      )
    })

    it('ignores being asked again and another refusal', () => {
      for (const event of except('canceled', 'confirmed')) {
        expect(stopWorkingTransition(refused, event)).toBe(refused)
      }
    })
  })
})
