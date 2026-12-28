import type {UpdateEvent} from './machine'
import type {Update} from '@uz/contract/updates'

import {expect, it} from 'vitest'

import {updateTransition} from './machine'

const failure = {reason: 'unverified'} as const

const none: Update = {status: 'none'}
const available: Update = {status: 'available', version: '1.1.0'}
const newer: Update = {status: 'available', version: '1.2.0'}

const downloading: Update = {
  status: 'downloading',
  version: '1.1.0',
  percent: 0,
}

const ready: Update = {status: 'ready', version: '1.1.0'}
const failed: Update = {status: 'failed', version: '1.1.0', failure}

// @ts-expect-error a failed update holds its reason
void ({status: 'failed', version: '1.1.0'} satisfies Update)

const EVENTS: UpdateEvent[] = [
  {type: 'found', version: '1.1.0'},
  {type: 'found', version: '1.2.0'},
  {type: 'started'},
  {type: 'progressed', percent: 40},
  {type: 'downloaded'},
  {type: 'failed', failure},
  {type: 'dismissed'},
]

const same = 'same'

it.each<[Update, (Update | typeof same)[]]>([
  [none, [available, newer, same, same, same, same, same]],
  [available, [same, newer, downloading, same, same, same, same]],
  [
    downloading,
    [same, same, same, {...downloading, percent: 40}, ready, failed, same],
  ],
  [ready, [same, same, downloading, same, same, same, same]],
  [failed, [same, newer, downloading, same, same, same, available]],
])('moves $status as each event asks, and ignores the rest', (state, next) => {
  for (const [index, event] of EVENTS.entries()) {
    const expected = next[index]
    const after = updateTransition(state, event)

    expect(after).toEqual(expected === same ? state : expected)
    expect(after === state).toBe(expected === same)
  }
})
