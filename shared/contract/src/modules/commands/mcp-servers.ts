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

/** One add action: each entry is on in new Trees and off in existing ones. */
const McpServerAddCommand = z.strictObject({
  type: z.literal('mcp-server.add'),
  servers: z.array(McpServerDraftSchema).min(1),
})

/** Reaches every Tree that uses it, from its next Reply. */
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

/** Switches it off in every Tree. */
const McpServerDeleteCommand = z.strictObject({
  type: z.literal('mcp-server.delete'),
  id: McpServerIdSchema,
})

/** Reads the user's own setup and saves nothing: `mcp-server.add` does. */
const McpServerImportCommand = z.strictObject({
  type: z.literal('mcp-server.import'),
  from: McpImportSourceSchema,
})

/** Opens the server's sign-in page; `MCP_SERVER_STATUS` tells how it went. */
const McpServerSignInCommand = z.strictObject({
  type: z.literal('mcp-server.sign-in'),
  serverId: McpServerIdSchema,
  provider: ProviderIdSchema,
})

/** The sign-in waiting on the page then fails as canceled. */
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
