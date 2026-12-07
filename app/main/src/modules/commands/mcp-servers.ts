import type {HandlerDeps, Handlers} from './handlers'
import type {McpServerDraft, McpServerEntry} from '@uz/contract/mcp-servers'

import {isDeepStrictEqual} from 'node:util'

import {NotFoundError, found} from './not-found'
import {settlePluginWhole} from './skills'

type McpServerCommand = `mcp-server.${string}` | 'tree.set-mcp-server'

const GONE_FROM_LIBRARY = 'That MCP server is no longer in the library.'

function inLibrary(entry: McpServerEntry | null): McpServerEntry {
  if (!entry) throw new NotFoundError(GONE_FROM_LIBRARY)

  return entry
}

function sameServer(entry: McpServerEntry, server: McpServerDraft) {
  return (
    entry.name === server.name &&
    isDeepStrictEqual(entry.transport, server.transport)
  )
}

function publishLibrary({mcp, publish}: HandlerDeps) {
  publish(mcp.libraryChanged())
}

export const mcpServerHandlers = {
  'mcp-server.add': ({servers}, deps) => {
    const entries = deps.mcpServers.add(servers, deps.now())
    publishLibrary(deps)
    deps.mcp.check(entries.map(({id, transport}) => ({id, transport})))

    return {entries}
  },

  'mcp-server.update': ({id, name, transport}, deps) => {
    const before = deps.mcpServers.entry(id)
    const entry = inLibrary(deps.mcpServers.update(id, {name, transport}))

    const changed = !isDeepStrictEqual(before?.transport, transport)

    if (changed) deps.mcp.forgetStatus(id)

    publishLibrary(deps)

    if (changed) deps.mcp.check([{id, transport}])

    return entry
  },

  'mcp-server.set-on-in-new-trees': ({id, on}, deps) => {
    const entry = inLibrary(deps.mcpServers.setOnInNewTrees(id, on))
    publishLibrary(deps)

    if (on) deps.mcp.check([{id: entry.id, transport: entry.transport}])

    return entry
  },

  'mcp-server.delete': ({id}, deps) => {
    const deleted = deps.mcpServers.delete(id)

    if (!deleted) throw new NotFoundError(GONE_FROM_LIBRARY)

    deps.mcp.forgetStatus(id)
    publishLibrary(deps)

    for (const treeId of deleted.treeIds) {
      const tree = deps.trees.get(treeId)

      if (tree) deps.publish({type: 'TREE_CHANGED', tree})
    }

    return {}
  },

  'mcp-server.import': async ({from}, {mcp, mcpServers}) => {
    const imported = await mcp.import(from)
    const {entries} = mcpServers.list()

    return {
      ...imported,
      servers: imported.servers.filter(
        server => !entries.some(entry => sameServer(entry, server))
      ),
    }
  },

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
    const {transport} = inLibrary(deps.mcpServers.entry(serverId))

    const switched = found(deps.trees.setMcpServer(treeId, serverId, on))
    const pluginId = deps.skills.pluginOfServer(serverId)

    const tree =
      pluginId === null
        ? switched
        : found(settlePluginWhole(deps, {treeId, pluginId, on}))

    deps.publish({type: 'TREE_CHANGED', tree})

    if (on) deps.mcp.check([{id: serverId, transport}])

    return tree
  },
} satisfies Pick<Handlers, Extract<keyof Handlers, McpServerCommand>>
