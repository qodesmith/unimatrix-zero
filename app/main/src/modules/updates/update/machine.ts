import type {Transitions} from '@uz/contract/state-machine'
import type {Update, UpdateFailure} from '@uz/contract/updates'

import {machine} from '@uz/contract/state-machine'

export type UpdateEvent =
  | {type: 'found'; version: string}
  | {type: 'started'}
  | {type: 'progressed'; percent: number}
  | {type: 'downloaded'}
  | {type: 'failed'; failure: UpdateFailure}
  | {type: 'dismissed'}

export const initialUpdate: Update = {status: 'none'}

function available(_state: Update, {version}: {version: string}): Update {
  return {status: 'available', version}
}

function started({version}: {version: string}): Update {
  return {status: 'downloading', version, percent: 0}
}

const transitions = {
  none: {found: available},
  available: {found: available, started},
  downloading: {
    progressed: (state, {percent}) => ({...state, percent}),
    downloaded: ({version}) => ({status: 'ready', version}),
    failed: ({version}, {failure}) => ({status: 'failed', version, failure}),
  },
  ready: {started},
  failed: {
    found: (state, event) =>
      event.version === state.version ? state : available(state, event),
    started,
    dismissed: ({version}) => ({status: 'available', version}),
  },
} satisfies Transitions<Update, UpdateEvent>

export const updateTransition = machine<Update, UpdateEvent>(transitions)
