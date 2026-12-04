import type {McpDropped, McpServerEntry} from '@uz/contract/mcp-servers'

import {bridge} from '#modules/bridge/main'
import {toast} from 'sonner'

import {droppedText} from './words'

async function turnOn(treeId: string, entries: McpServerEntry[]) {
  for (const {id} of entries) {
    const outcome = await bridge().send({
      type: 'tree.set-mcp-server',
      treeId,
      serverId: id,
      on: true,
    })

    if (!outcome.ok) {
      toast(outcome.error.message)

      return
    }
  }
}

interface Added {
  entries: McpServerEntry[]
  dropped: McpDropped[]
  /** The Tree open behind Settings, which the toast offers to turn them on in. */
  openTreeId: string | null
}

export function toastAdded({entries, dropped, openTreeId}: Added) {
  const [only] = entries
  const one = entries.length === 1 && only !== undefined

  const reach = one
    ? 'It’s on in new Trees, and off in the Trees you already made.'
    : 'They’re on in new Trees, and off in the Trees you already made.'

  toast(one ? `Added “${only.name}”` : `Added ${entries.length} MCP servers`, {
    description: [reach, droppedText(dropped)].filter(Boolean).join(' '),
    action:
      openTreeId === null
        ? undefined
        : {
            label: 'Turn on in this Tree',
            onClick: () => void turnOn(openTreeId, entries),
          },
  })
}
