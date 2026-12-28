import type {Transitions} from '#modules/state-machine/main'
import type {CommandResult} from '@uz/contract/commands'

import {machine} from '#modules/state-machine/main'

export type CheckState =
  | {status: 'idle'}
  | {status: 'checking'}
  | {status: 'up-to-date'}
  | {status: 'needs-reinstall'}
  | {status: 'failed-here'}
  | {status: 'refused'; message: string}

export type CheckEvent =
  | {type: 'asked'}
  | {type: 'answered'; outcome: CommandResult<'updates.check'>['outcome']}
  | {type: 'refused'; message: string}

export const initialCheck: CheckState = {status: 'idle'}

function asked(): CheckState {
  return {status: 'checking'}
}

const ANSWERS = {
  found: initialCheck,
  latest: {status: 'up-to-date'},
  'needs-reinstall': {status: 'needs-reinstall'},
  'failed-here': {status: 'failed-here'},
} as const satisfies Record<string, CheckState>

const transitions = {
  idle: {asked},
  checking: {
    answered: (_state, {outcome}) => ANSWERS[outcome],
    refused: (_state, {message}) => ({status: 'refused', message}),
  },
  'up-to-date': {asked},
  'needs-reinstall': {asked},
  'failed-here': {asked},
  refused: {asked},
} satisfies Transitions<CheckState, CheckEvent>

export const checkTransition = machine<CheckState, CheckEvent>(transitions)
