import type {McpServerStatus} from '@anthropic-ai/claude-agent-sdk'

import {expect, it} from 'vitest'

import {createMcpTools} from './mcp-tools'

function connected(
  name: string,
  tools: NonNullable<McpServerStatus['tools']>
): McpServerStatus {
  return {name, status: 'connected', tools}
}

it('reads the tools from claude only for a tool it hasn’t listed yet, reporting each read, and takes a tool as read-only only when its server marks it so', async () => {
  const reads: McpServerStatus[][] = [
    [
      connected('fake-tools', [
        {name: 'peek', annotations: {readOnly: true}},
        {name: 'poke', annotations: {destructive: true}},
      ]),
    ],
    [
      connected('fake-tools', [{name: 'peek', annotations: {readOnly: true}}]),
      connected('late', [{name: 'look.up', annotations: {readOnly: true}}]),
    ],
  ]

  const reported: McpServerStatus[][] = []
  let read = 0
  const tools = createMcpTools(servers => reported.push(servers))

  tools.readFrom(async () => reads[read++] ?? [])

  expect(await tools.isReadOnly('mcp__fake-tools__peek')).toBe(true)
  expect(await tools.isReadOnly('mcp__fake-tools__poke')).toBe(false)
  expect(read).toBe(1)

  expect(await tools.isReadOnly('mcp__late__look_up')).toBe(true)
  expect(read).toBe(2)
  expect(reported).toEqual(reads)
})

it('asks about a tool it can’t look up, before claude can be read and when the read fails', async () => {
  const tools = createMcpTools(() => undefined)

  expect(await tools.isReadOnly('mcp__fake-tools__peek')).toBe(false)

  tools.readFrom(async () => {
    throw new Error('claude has gone')
  })

  expect(await tools.isReadOnly('mcp__fake-tools__peek')).toBe(false)
})
