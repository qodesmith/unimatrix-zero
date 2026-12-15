import type {SignOutEvent, SignOutState} from './machine'

import {describe, expect, it} from 'vitest'

import {initialSignOut, signOutTransition} from './machine'

const counting = {status: 'counting'} satisfies SignOutState
const asking = {status: 'asking', count: 2} satisfies SignOutState
const signingOut = {status: 'signingOut'} satisfies SignOutState

const refused = {
  status: 'refused',
  error: 'Claude is busy.',
} satisfies SignOutState

// @ts-expect-error only asking holds a count
void ({status: 'signingOut', count: 2} satisfies SignOutState)

const ALL: SignOutEvent[] = [
  {type: 'pressed'},
  {type: 'counted', count: 2},
  {type: 'confirmed'},
  {type: 'canceled'},
  {type: 'signedOut'},
  {type: 'refused', error: 'Not now'},
]

function except(...types: SignOutEvent['type'][]) {
  return ALL.filter(event => !types.includes(event.type))
}

describe('the sign out machine', () => {
  describe('idle', () => {
    it('counts the running Replies once pressed', () => {
      expect(signOutTransition(initialSignOut, {type: 'pressed'})).toEqual(
        counting
      )
    })

    it('ignores every event but pressed', () => {
      for (const event of except('pressed')) {
        expect(signOutTransition(initialSignOut, event)).toBe(initialSignOut)
      }
    })
  })

  describe('counting', () => {
    it('signs out at once when no Reply runs, and asks first while one does', () => {
      expect(signOutTransition(counting, {type: 'counted', count: 0})).toEqual(
        signingOut
      )
      expect(signOutTransition(counting, {type: 'counted', count: 1})).toEqual({
        status: 'asking',
        count: 1,
      })
    })

    it('holds main’s refusal to count', () => {
      expect(
        signOutTransition(counting, {type: 'refused', error: 'Claude is busy.'})
      ).toEqual(refused)
    })

    it('ignores pressing, confirming, canceling and signing out while it counts', () => {
      for (const event of except('counted', 'refused')) {
        expect(signOutTransition(counting, event)).toBe(counting)
      }
    })
  })

  describe('asking', () => {
    it('signs out once confirmed, and goes back to idle when canceled', () => {
      expect(signOutTransition(asking, {type: 'confirmed'})).toEqual(signingOut)
      expect(signOutTransition(asking, {type: 'canceled'})).toBe(initialSignOut)
    })

    it('ignores every other event', () => {
      for (const event of except('confirmed', 'canceled')) {
        expect(signOutTransition(asking, event)).toBe(asking)
      }
    })
  })

  describe('signingOut', () => {
    it('goes back to idle once signed out, and holds main’s refusal', () => {
      expect(signOutTransition(signingOut, {type: 'signedOut'})).toBe(
        initialSignOut
      )
      expect(
        signOutTransition(signingOut, {
          type: 'refused',
          error: 'Claude is busy.',
        })
      ).toEqual(refused)
    })

    it('ignores every other event', () => {
      for (const event of except('signedOut', 'refused')) {
        expect(signOutTransition(signingOut, event)).toBe(signingOut)
      }
    })
  })

  describe('refused', () => {
    it('counts again once pressed', () => {
      expect(signOutTransition(refused, {type: 'pressed'})).toEqual(counting)
    })

    it('ignores every other event', () => {
      for (const event of except('pressed')) {
        expect(signOutTransition(refused, event)).toBe(refused)
      }
    })
  })
})
