import {expect, it} from 'vitest'

import {outsideSandboxNoticeFor} from './outside-sandbox-words'

it('names the empty drive and the Provider, and adds that Provider to those told', () => {
  expect(outsideSandboxNoticeFor('chatgpt', ['D:'], ['claude'])).toEqual({
    body: 'Drive D: has nothing in it, like a disc drive with no disc or a card reader with no card. While it’s empty, ChatGPT can’t run a command outside the Sandbox on this computer. Commands inside the Sandbox still work.',
    toldFor: ['claude', 'chatgpt'],
  })
})

it('shows nothing once the Provider has been told', () => {
  expect(outsideSandboxNoticeFor('chatgpt', ['D:'], ['chatgpt'])).toBeNull()
})

it('names two empty drives, and three or more, as a list', () => {
  expect(outsideSandboxNoticeFor('chatgpt', ['D:', 'E:'], [])?.body).toBe(
    'Drives D: and E: have nothing in them, like a disc drive with no disc or a card reader with no card. While they’re empty, ChatGPT can’t run a command outside the Sandbox on this computer. Commands inside the Sandbox still work.'
  )
  expect(outsideSandboxNoticeFor('chatgpt', ['D:', 'E:', 'F:'], [])?.body).toBe(
    'Drives D:, E: and F: have nothing in them, like a disc drive with no disc or a card reader with no card. While they’re empty, ChatGPT can’t run a command outside the Sandbox on this computer. Commands inside the Sandbox still work.'
  )
})
