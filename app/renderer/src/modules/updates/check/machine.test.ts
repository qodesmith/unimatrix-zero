import type {CheckEvent, CheckState} from './machine'

import {expect, it} from 'vitest'

import {checkTransition} from './machine'

const idle: CheckState = {status: 'idle'}
const checking: CheckState = {status: 'checking'}
const upToDate: CheckState = {status: 'up-to-date'}
const reinstall: CheckState = {status: 'needs-reinstall'}
const failedHere: CheckState = {status: 'failed-here'}
const refused: CheckState = {status: 'refused', message: 'Offline.'}

// @ts-expect-error a refused check holds its words
void ({status: 'refused'} satisfies CheckState)

const EVENTS: CheckEvent[] = [
  {type: 'asked'},
  {type: 'answered', outcome: 'found'},
  {type: 'answered', outcome: 'latest'},
  {type: 'answered', outcome: 'needs-reinstall'},
  {type: 'answered', outcome: 'failed-here'},
  {type: 'refused', message: 'Offline.'},
]

const same = 'same'

it.each<[CheckState, (CheckState | typeof same)[]]>([
  [idle, [checking, same, same, same, same, same]],
  [checking, [same, idle, upToDate, reinstall, failedHere, refused]],
  [upToDate, [checking, same, same, same, same, same]],
  [reinstall, [checking, same, same, same, same, same]],
  [failedHere, [checking, same, same, same, same, same]],
  [refused, [checking, same, same, same, same, same]],
])('moves $status as each event asks, and ignores the rest', (state, next) => {
  for (const [index, event] of EVENTS.entries()) {
    const expected = next[index]
    const after = checkTransition(state, event)

    expect(after).toEqual(expected === same ? state : expected)
    expect(after === state).toBe(expected === same)
  }
})
