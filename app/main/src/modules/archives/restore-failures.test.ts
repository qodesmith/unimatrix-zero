import {expect, it} from 'vitest'

import {restoreFailure, WAIT_FOR_REPLY} from './restore-failures'

function locked(title: string | null) {
  return {
    tree: {id: 'tree', title},
    error: Object.assign(new Error('EPERM'), {code: 'EPERM'}),
  }
}

it('names every Tree that failed, each kind with its own next step', () => {
  const {message} = restoreFailure(
    [
      locked('Budget'),
      {
        tree: {id: 'plan', title: 'Plan'},
        error: new Error('The disk is full.'),
      },
      locked(null),
    ],
    1
  )

  expect(message).toBe(
    'Another program is using the files of “Budget” and “Untitled Tree”, so they weren’t fully restored. Nothing was lost. Close any program that may have them open, or wait a minute, then click Restore again. Something went wrong with “Plan”. Nothing was lost. Click Restore to try again. What went wrong: The disk is full. Everything else was restored.'
  )
})

it('says only to wait when a Reply is all that stopped it', () => {
  const failure = {
    tree: {id: 'budget', title: 'Budget'},
    error: new Error(WAIT_FOR_REPLY),
  }

  expect(restoreFailure([failure], 0).message).toBe(
    'Wait for the Reply to finish, then restore.'
  )
})
