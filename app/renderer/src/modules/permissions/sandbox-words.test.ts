import {describe, expect, it} from 'vitest'

import {sandboxLine, sandboxNoticeFor, stillAsks} from './sandbox-words'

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

it('says to update to Windows 11, for the Provider only Windows 11 would bring the Sandbox to', () => {
  expect(
    sandboxLine([
      {provider: 'claude', reason: 'not-on-this-platform'},
      {provider: 'chatgpt', reason: 'update-to-windows-11'},
    ])
  ).toBe(
    'On this computer, Claude’s and ChatGPT’s commands aren’t kept to the Tree’s files and off the internet. Update to Windows 11, and ChatGPT’s will be.'
  )
})

it('says to disconnect the network drive or take out the disc, for the Provider a drive keeps out', () => {
  expect(
    sandboxLine([
      {provider: 'claude', reason: 'not-on-this-platform'},
      {provider: 'chatgpt', reason: 'drive-out-of-reach'},
    ])
  ).toBe(
    'On this computer, Claude’s and ChatGPT’s commands aren’t kept to the Tree’s files and off the internet. Disconnect the network drive or take out the disc, and ChatGPT’s will be.'
  )
})

describe('the notice', () => {
  const both = [
    {provider: 'claude', reason: 'not-on-this-platform'},
    {provider: 'chatgpt', reason: 'update-windows'},
  ] as const

  it('shows nothing under Full access, which doesn’t use the Sandbox', () => {
    expect(sandboxNoticeFor('full-access', both, [])).toBeNull()
  })

  it('shows nothing once every Provider has been told', () => {
    expect(
      sandboxNoticeFor('supervised', both, ['claude', 'chatgpt'])
    ).toBeNull()
  })

  it('names only the Provider not yet told, and adds it to those told', () => {
    expect(sandboxNoticeFor('supervised', both, ['claude'])).toEqual({
      line: 'On this computer, ChatGPT’s commands aren’t kept to the Tree’s files and off the internet. Update Windows, and ChatGPT’s will be.',
      stillAsks:
        'Under Supervised, you’re still asked before a command runs, unless it only reads.',
      toldFor: ['claude', 'chatgpt'],
    })
  })
})

it('says the Reviewer still decides under Auto, and that every other mode still asks', () => {
  expect(stillAsks('auto')).toBe(
    'Under Auto, the Reviewer still decides before a command runs.'
  )
  expect(stillAsks('auto-accept-edits')).toBe(
    'Under Auto-accept edits, you’re still asked before a command runs, unless it only reads or only changes files in the Tree’s folder.'
  )
  expect(stillAsks('supervised')).toBe(
    'Under Supervised, you’re still asked before a command runs, unless it only reads.'
  )
})
