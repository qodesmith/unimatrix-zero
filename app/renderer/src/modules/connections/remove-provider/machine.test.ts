import type {RemoveEvent, RemoveState} from './machine'

import {describe, expect, it} from 'vitest'

import {initialRemove, removeTransition} from './machine'

const asking = {status: 'asking', count: null} satisfies RemoveState
const counted = {status: 'asking', count: 2} satisfies RemoveState
const removing = {status: 'removing', count: 2} satisfies RemoveState

const refused = {
  status: 'refused',
  count: 2,
  error: 'Claude is busy.',
} satisfies RemoveState

// @ts-expect-error only a refusal holds an error
void ({status: 'removing', count: 2, error: 'Gone'} satisfies RemoveState)

const ALL: RemoveEvent[] = [
  {type: 'opened'},
  {type: 'counted', count: 3},
  {type: 'confirmed'},
  {type: 'canceled'},
  {type: 'removed'},
  {type: 'refused', error: 'Not now'},
]

function except(...types: RemoveEvent['type'][]) {
  return ALL.filter(event => !types.includes(event.type))
}

describe('the remove a Provider machine', () => {
  describe('closed', () => {
    it('asks once opened, before the running Replies are counted', () => {
      expect(removeTransition(initialRemove, {type: 'opened'})).toEqual(asking)
    })

    it('ignores every event but opened', () => {
      for (const event of except('opened')) {
        expect(removeTransition(initialRemove, event)).toBe(initialRemove)
      }
    })
  })

  describe('asking', () => {
    it('shows the count, removes once confirmed, even before the count, and closes when canceled', () => {
      expect(removeTransition(asking, {type: 'counted', count: 2})).toEqual(
        counted
      )
      expect(removeTransition(counted, {type: 'confirmed'})).toEqual(removing)
      expect(removeTransition(asking, {type: 'confirmed'})).toEqual({
        status: 'removing',
        count: null,
      })
      expect(removeTransition(asking, {type: 'canceled'})).toBe(initialRemove)
    })

    it('ignores opening again, removed and a refusal, which only a remove can bring', () => {
      for (const event of except('counted', 'confirmed', 'canceled')) {
        expect(removeTransition(asking, event)).toBe(asking)
      }
    })
  })

  describe('removing', () => {
    it('closes once removed, and holds main’s refusal', () => {
      expect(removeTransition(removing, {type: 'removed'})).toBe(initialRemove)
      expect(
        removeTransition(removing, {type: 'refused', error: 'Claude is busy.'})
      ).toEqual(refused)
    })

    it('ignores every other event', () => {
      for (const event of except('removed', 'refused')) {
        expect(removeTransition(removing, event)).toBe(removing)
      }
    })
  })

  describe('refused', () => {
    it('removes again once confirmed, closes when canceled, and takes a late count', () => {
      expect(removeTransition(refused, {type: 'confirmed'})).toEqual(removing)
      expect(removeTransition(refused, {type: 'canceled'})).toBe(initialRemove)
      expect(removeTransition(refused, {type: 'counted', count: 3})).toEqual({
        ...refused,
        count: 3,
      })
    })

    it('ignores opening again, removed and another refusal', () => {
      for (const event of except('confirmed', 'canceled', 'counted')) {
        expect(removeTransition(refused, event)).toBe(refused)
      }
    })
  })
})
