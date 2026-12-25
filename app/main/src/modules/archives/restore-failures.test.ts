import {expect, it} from 'vitest'

import {ReplyRunning, restoreFailure} from './restore-failures'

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

function replying(title: string) {
  return {tree: {id: title, title}, error: new ReplyRunning()}
}

it('names the Tree a running Reply stopped, and says what else was restored', () => {
  expect(restoreFailure([replying('Budget')], 2).message).toBe(
    'A Reply is still running in “Budget”, so it wasn’t restored. Wait for the Reply to finish, then click Restore again. Everything else was restored.'
  )
})

it('gives running Replies their own next step among other failures', () => {
  const {message} = restoreFailure(
    [
      replying('Budget'),
      {
        tree: {id: 'plan', title: 'Plan'},
        error: new Error('The disk is full.'),
      },
      replying('Trip'),
    ],
    0
  )

  expect(message).toBe(
    'A Reply is still running in “Budget” and “Trip”, so they weren’t restored. Wait for the Replies to finish, then click Restore again. Something went wrong with “Plan”. Nothing was lost. Click Restore to try again. What went wrong: The disk is full.'
  )
})
