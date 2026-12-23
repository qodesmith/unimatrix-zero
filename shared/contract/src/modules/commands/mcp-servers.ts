import {
  McpImportResultSchema,
  McpImportSourceSchema,
  McpServerDraftSchema,
  McpServerEntrySchema,
  McpServerIdSchema,
  McpServerNameSchema,
  McpTransportSchema,
} from '#modules/mcp-servers/main'
import {ProviderIdSchema} from '#modules/providers/main'
import {TreeSchema} from '#modules/trees/main'
import {z} from 'zod'

const McpServerAddCommand = z.strictObject({
  type: z.literal('mcp-server.add'),
  servers: z.array(McpServerDraftSchema).min(1),
})

const McpServerUpdateCommand = z.strictObject({
  type: z.literal('mcp-server.update'),
  id: McpServerIdSchema,
  name: McpServerNameSchema,
  transport: McpTransportSchema,
})

const McpServerSetOnInNewTreesCommand = z.strictObject({
  type: z.literal('mcp-server.set-on-in-new-trees'),
  id: McpServerIdSchema,
  on: z.boolean(),
})

const McpServerDeleteCommand = z.strictObject({
  type: z.literal('mcp-server.delete'),
  id: McpServerIdSchema,
})

const McpServerImportCommand = z.strictObject({
  type: z.literal('mcp-server.import'),
  from: McpImportSourceSchema,
})

const McpServerSignInCommand = z.strictObject({
  type: z.literal('mcp-server.sign-in'),
  serverId: McpServerIdSchema,
  provider: ProviderIdSchema,
})

const McpServerCancelSignInCommand = z.strictObject({
  type: z.literal('mcp-server.cancel-sign-in'),
  serverId: McpServerIdSchema,
  provider: ProviderIdSchema,
})

const TreeSetMcpServerCommand = z.strictObject({
  type: z.literal('tree.set-mcp-server'),
  treeId: z.uuid(),
  serverId: McpServerIdSchema,
  on: z.boolean(),
})

export const MCP_SERVER_COMMANDS = [
  McpServerAddCommand,
  McpServerUpdateCommand,
  McpServerSetOnInNewTreesCommand,
  McpServerDeleteCommand,
  McpServerImportCommand,
  McpServerSignInCommand,
  McpServerCancelSignInCommand,
  TreeSetMcpServerCommand,
] as const

const Done = z.strictObject({})

export const MCP_SERVER_RESULTS = {
  'mcp-server.add': z.strictObject({entries: z.array(McpServerEntrySchema)}),
  'mcp-server.update': McpServerEntrySchema,
  'mcp-server.set-on-in-new-trees': McpServerEntrySchema,
  'mcp-server.delete': Done,
  'mcp-server.import': McpImportResultSchema,
  'mcp-server.sign-in': Done,
  'mcp-server.cancel-sign-in': Done,
  'tree.set-mcp-server': TreeSchema,
} as const
