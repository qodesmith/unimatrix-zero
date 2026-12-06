import type {SignInEvent, SignInState} from './machine'

import {expect, it} from 'vitest'

import {initialSignIn, signInTransition} from './machine'

const waiting: SignInState = {status: 'waiting'}
const refused: SignInState = {status: 'refused', error: 'Closed'}

const clicked: SignInEvent = {type: 'clicked'}
const finished: SignInEvent = {type: 'finished'}
const refusal: SignInEvent = {type: 'refused', error: 'Closed'}
const canceled: SignInEvent = {type: 'canceled'}

it('waits once clicked, and ignores the rest while idle', () => {
  expect(signInTransition(initialSignIn, clicked)).toEqual(waiting)

  for (const event of [finished, refusal, canceled]) {
    expect(signInTransition(initialSignIn, event)).toBe(initialSignIn)
  }
})

it('goes back to idle on canceled while waiting, so the refusal that follows shows nothing', () => {
  const back = signInTransition(waiting, canceled)

  expect(back).toEqual(initialSignIn)
  expect(signInTransition(back, refusal)).toBe(back)
})

it('goes back to idle once signed in, holds main’s refusal, and takes no second click while waiting', () => {
  expect(signInTransition(waiting, finished)).toEqual(initialSignIn)
  expect(signInTransition(waiting, refusal)).toEqual(refused)
  expect(signInTransition(waiting, clicked)).toBe(waiting)
})

it('tries again after a refusal, ignoring the rest', () => {
  expect(signInTransition(refused, clicked)).toEqual(waiting)

  for (const event of [finished, refusal, canceled]) {
    expect(signInTransition(refused, event)).toBe(refused)
  }
})
