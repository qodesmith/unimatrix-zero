import type {HandlerDeps, Handlers} from './handlers'
import type {McpServerEntry} from '@uz/contract/mcp-servers'

import {NotFoundError, found} from './not-found'

type McpServerCommand = `mcp-server.${string}` | 'tree.set-mcp-server'

const GONE_FROM_LIBRARY = 'That MCP server is no longer in the library.'

function inLibrary(entry: McpServerEntry | null): McpServerEntry {
  if (!entry) throw new NotFoundError(GONE_FROM_LIBRARY)

  return entry
}

function publishLibrary({mcpServers, publish}: HandlerDeps) {
  publish({type: 'MCP_SERVERS_CHANGED', mcpServers: mcpServers.list()})
}

export const mcpServerHandlers = {
  'mcp-server.add': ({servers}, deps) => {
    const entries = deps.mcpServers.add(servers, deps.now())
    publishLibrary(deps)

    return {entries}
  },

  'mcp-server.update': ({id, name, transport}, deps) => {
    const entry = inLibrary(deps.mcpServers.update(id, {name, transport}))
    publishLibrary(deps)

    return entry
  },

  'mcp-server.set-on-in-new-trees': ({id, on}, deps) => {
    const entry = inLibrary(deps.mcpServers.setOnInNewTrees(id, on))
    publishLibrary(deps)

    return entry
  },

  'mcp-server.delete': ({id}, deps) => {
    const deleted = deps.mcpServers.delete(id)

    if (!deleted) throw new NotFoundError(GONE_FROM_LIBRARY)

    publishLibrary(deps)

    for (const treeId of deleted.treeIds) {
      const tree = deps.trees.get(treeId)

      if (tree) deps.publish({type: 'TREE_CHANGED', tree})
    }

    return {}
  },

  'mcp-server.import': async ({from}, {mcp}) => mcp.import(from),

  'mcp-server.sign-in': async ({serverId, provider}, {mcpServers, mcp}) => {
    const {id, transport} = inLibrary(mcpServers.entry(serverId))
    await mcp.signIn(provider, {id, transport})

    return {}
  },

  'mcp-server.cancel-sign-in': ({serverId, provider}, {mcp}) => {
    mcp.cancelSignIn(provider, serverId)

    return {}
  },

  'tree.set-mcp-server': ({treeId, serverId, on}, deps) => {
    inLibrary(deps.mcpServers.entry(serverId))

    const tree = found(deps.trees.setMcpServer(treeId, serverId, on))
    deps.publish({type: 'TREE_CHANGED', tree})

    return tree
  },
} satisfies Pick<Handlers, Extract<keyof Handlers, McpServerCommand>>
