import type {Command, CommandOutcome, CommandType} from '@uz/contract/commands'
import type {AppEvent} from '@uz/contract/events'
import type {
  McpImportResult,
  McpImportSource,
  McpServerEntry,
} from '@uz/contract/mcp-servers'
import type {Tree} from '@uz/contract/trees'

import {newMcpServerId} from '@uz/contract/mcp-servers'

export type McpServerCommand = Extract<
  Command,
  {type: `mcp-server.${string}` | 'tree.set-mcp-server'}
>

export function isMcpServerCommand(
  command: Command
): command is McpServerCommand {
  return (
    command.type.startsWith('mcp-server.') ||
    command.type === 'tree.set-mcp-server'
  )
}

type ChangeTree = (
  treeId: string,
  edit: (tree: Tree) => Tree
) => CommandOutcome<CommandType>

interface FakeMcpServersInput {
  entries: McpServerEntry[]
  imports: Partial<Record<McpImportSource, McpImportResult>>
  trees: Tree[]
  publish: (event: AppEvent) => void
  changeTree: ChangeTree
  /** Null for a library server's switch. */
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
}: FakeMcpServersInput) {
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
  ): CommandOutcome<CommandType> {
    const entry = entries.find(found => found.id === id)

    if (!entry) return gone

    Object.assign(entry, changes)
    changed()

    return {ok: true, value: {...entry}}
  }

  function remove(id: string): CommandOutcome<CommandType> {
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

  return (command: McpServerCommand): CommandOutcome<CommandType> => {
    switch (command.type) {
      case 'mcp-server.add': {
        const added = command.servers.map(server => {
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
      }

      case 'mcp-server.update': {
        const {id, name, transport} = command

        return change(id, {name, transport})
      }

      case 'mcp-server.set-on-in-new-trees':
        return change(command.id, {onInNewTrees: command.on})

      case 'mcp-server.delete':
        return remove(command.id)

      case 'mcp-server.import':
        return {
          ok: true,
          value: imports[command.from] ?? {
            servers: [],
            dropped: [],
            file: null,
          },
        }

      case 'mcp-server.sign-in':
      case 'mcp-server.cancel-sign-in':
        return {ok: true, value: {}}

      case 'tree.set-mcp-server': {
        const {serverId, on} = command

        return changeTree(
          command.treeId,
          switchPluginServer(serverId, on) ??
            (tree => {
              const others = tree.mcpServerIds.filter(id => id !== serverId)

              return {
                ...tree,
                mcpServerIds: on ? [...others, serverId] : others,
              }
            })
        )
      }

      default:
        throw new Error('Unknown MCP server command.')
    }
  }
}
