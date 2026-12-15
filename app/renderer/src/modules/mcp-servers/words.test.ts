import {knownCapabilities} from '#modules/connections/main'
import {CAPABILITIES} from '#modules/test-providers/main'
import {expect, it} from 'vitest'

import {foundNothingText, sseNote} from './words'

it('names in an SSE server’s note only the Providers whose capabilities are known', () => {
  const known = knownCapabilities([
    {
      provider: 'claude',
      status: 'ready',
      account: null,
      capabilities: null,
      sandbox: null,
      signedOutBy: null,
      program: null,
    },
    {
      provider: 'chatgpt',
      status: 'ready',
      account: null,
      capabilities: {...CAPABILITIES.chatgpt, sseMcp: false},
      sandbox: null,
      signedOutBy: null,
      program: null,
    },
  ])

  expect(sseNote(known)).toBe('ChatGPT can’t use it.')
})

it('says that servers Claude Code keeps for a single project aren’t imported, when a Claude Code import finds nothing', () => {
  expect(
    foundNothingText({
      from: 'claude-code',
      file: '/home/sam/.claude.json',
      dropped: [],
    })
  ).toBe(
    'Found no MCP servers to add in /home/sam/.claude.json. Servers Claude Code keeps for a single project aren’t imported.'
  )
})
