import {expect, it} from 'vitest'

import {sandboxLine, stillAsks} from './sandbox-words'

it('names each Provider whose commands can reach more, in plain words, and says nothing where every Sandbox runs', () => {
  expect(sandboxLine([])).toBeNull()
  expect(
    sandboxLine([{provider: 'claude', reason: 'not-on-this-platform'}])
  ).toBe(
    'On this computer, Claude’s commands aren’t kept to the Tree’s files and off the internet.'
  )
  expect(
    sandboxLine([
      {provider: 'claude', reason: 'blocked-by-apparmor'},
      {provider: 'chatgpt', reason: 'blocked'},
    ])
  ).toBe(
    'On this computer, Claude’s and ChatGPT’s commands aren’t kept to the Tree’s files and off the internet.'
  )
})

it('says a Windows update would bring the Sandbox only for the Provider it would bring it to', () => {
  expect(
    sandboxLine([
      {provider: 'claude', reason: 'not-on-this-platform'},
      {provider: 'chatgpt', reason: 'update-windows'},
    ])
  ).toBe(
    'On this computer, Claude’s and ChatGPT’s commands aren’t kept to the Tree’s files and off the internet. Update Windows, and ChatGPT’s will be.'
  )
})

it('says the Reviewer still decides under Auto, and that every other mode still asks', () => {
  expect(stillAsks('auto')).toBe(
    'Under Auto, the Reviewer still decides before a command runs.'
  )
  expect(stillAsks('auto-accept-edits')).toBe(
    'Under Auto-accept edits, you’re still asked before a command runs, unless it only reads.'
  )
  expect(stillAsks('supervised')).toBe(
    'Under Supervised, you’re still asked before a command runs, unless it only reads.'
  )
})
