import {expect, it} from 'vitest'

import {outsideSandboxNoticeFor} from './outside-sandbox-words'

it('names the empty drive and the Provider, and adds that Provider to those told', () => {
  expect(outsideSandboxNoticeFor('chatgpt', ['D:'], ['claude'])).toEqual({
    body: 'Drive D: has nothing in it, so ChatGPT can’t run a command outside the Sandbox on this computer. Commands inside the Sandbox still work.',
    toldFor: ['claude', 'chatgpt'],
  })
})

it('shows nothing once the Provider has been told', () => {
  expect(outsideSandboxNoticeFor('chatgpt', ['D:'], ['chatgpt'])).toBeNull()
})
