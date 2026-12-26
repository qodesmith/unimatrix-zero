import type {Answers} from '#modules/test-main/main'
import type {CommandOutcome} from '@uz/contract/commands'
import type {AppEvent} from '@uz/contract/events'
import type {
  McpImportResult,
  McpImportSource,
  McpServerEntry,
} from '@uz/contract/mcp-servers'
import type {Tree} from '@uz/contract/trees'

import {newMcpServerId} from '@uz/contract/mcp-servers'

type ChangeTree = (
  treeId: string,
  edit: (tree: Tree) => Tree
) => CommandOutcome<'tree.open'>

interface FakeMcpServersInput {
  entries: McpServerEntry[]
  imports: Partial<Record<McpImportSource, McpImportResult>>
  trees: Tree[]
  publish: (event: AppEvent) => void
  changeTree: ChangeTree
  switchPluginServer: (
    serverId: string,
    on: boolean
  ) => ((tree: Tree) => Tree) | null
}

const gone = {ok: false, error: {code: 'not-found', message: 'Gone'}} as const

export function fakeMcpServers({
  entries,
  imports,
  trees,
  publish,
  changeTree,
  switchPluginServer,
}: FakeMcpServersInput): Answers {
  function changed() {
    publish({
      type: 'MCP_SERVERS_CHANGED',
      mcpServers: {entries: structuredClone(entries)},
      mcpServerStatus: [],
      missingPrograms: [],
    })
  }

  function change(
    id: string,
    changes: Partial<McpServerEntry>
  ): CommandOutcome<'mcp-server.update'> {
    const entry = entries.find(found => found.id === id)

    if (!entry) return gone

    Object.assign(entry, changes)
    changed()

    return {ok: true, value: {...entry}}
  }

  function remove(id: string): CommandOutcome<'mcp-server.delete'> {
    const index = entries.findIndex(entry => entry.id === id)

    if (index === -1) return gone

    entries.splice(index, 1)
    changed()

    for (const tree of trees.filter(found => found.mcpServerIds.includes(id))) {
      changeTree(tree.id, found => ({
        ...found,
        mcpServerIds: found.mcpServerIds.filter(serverId => serverId !== id),
      }))
    }

    return {ok: true, value: {}}
  }

  return {
    'mcp-server.add': ({servers}) => {
      const added = servers.map(server => {
        const taken = new Set(entries.map(entry => entry.id))

        const entry = {
          ...server,
          id: newMcpServerId(server.name, taken),
          onInNewTrees: true,
        }

        entries.push(entry)

        return entry
      })

      changed()

      return {ok: true, value: {entries: added}}
    },
    'mcp-server.update': ({id, name, transport}) =>
      change(id, {name, transport}),
    'mcp-server.set-on-in-new-trees': ({id, on}) =>
      change(id, {onInNewTrees: on}),
    'mcp-server.delete': ({id}) => remove(id),
    'mcp-server.import': ({from}) => ({
      ok: true,
      value: imports[from] ?? {servers: [], dropped: [], file: null},
    }),
    'mcp-server.sign-in': () => ({ok: true, value: {}}),
    'mcp-server.cancel-sign-in': () => ({ok: true, value: {}}),
    'tree.set-mcp-server': ({treeId, serverId, on}) =>
      changeTree(
        treeId,
        switchPluginServer(serverId, on) ??
          (tree => {
            const others = tree.mcpServerIds.filter(id => id !== serverId)

            return {...tree, mcpServerIds: on ? [...others, serverId] : others}
          })
      ),
  }
}
