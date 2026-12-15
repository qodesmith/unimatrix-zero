import {expect, it} from 'vitest'

import {removeWords, signOutWords} from './account-words'

it.each([
  [1, '1 Reply is running. Signing out stops it.'],
  [2, '2 Replies are running. Signing out stops them.'],
])('warns that signing out stops %i running Replies', (count, line) => {
  expect(signOutWords('claude', count)).toEqual({
    title: 'Sign out of Claude?',
    running: line,
  })
})

it.each([
  [0, null],
  [1, '1 Reply is running. Removing ChatGPT stops it.'],
  [3, '3 Replies are running. Removing ChatGPT stops them.'],
  [null, null],
])('warns that removing a Provider stops %s running Replies', (count, line) => {
  expect(removeWords('chatgpt', count)).toEqual({
    title: 'Remove ChatGPT?',
    running: line,
    description:
      'Removes ChatGPT from this app. Your Trees stay. You can download ChatGPT again later.',
    confirm: 'Remove ChatGPT',
  })
})
