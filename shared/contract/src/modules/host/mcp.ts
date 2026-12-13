import {McpServerConfigSchema} from '#modules/mcp-servers/main'
import {McpServerStatusEvent} from '#modules/providers/main'
import {z} from 'zod'

import {SignInRequestSchema} from './sign-in-request'

export const McpSignInRequestSchema = z.strictObject({
  server: McpServerConfigSchema,
  vendorProgram: SignInRequestSchema,
})

export type McpSignInRequest = z.infer<typeof McpSignInRequestSchema>

export const McpCheckRequestSchema = z.strictObject({
  servers: z.array(McpServerConfigSchema).min(1),
  vendorProgram: SignInRequestSchema,
})

export type McpCheckRequest = z.infer<typeof McpCheckRequestSchema>

/** A host knows its own Provider: main adds it. */
export const HostMcpServerStatusMessage = McpServerStatusEvent.omit({
  provider: true,
})

export type HostMcpServerStatus = z.infer<typeof HostMcpServerStatusMessage>

export const McpSignInPageMessage = z.strictObject({
  type: z.literal('MCP_SIGN_IN_PAGE'),
  requestId: z.string().min(1),
  url: z.url(),
})

export const McpSignInFinishedMessage = z.strictObject({
  type: z.literal('MCP_SIGN_IN_FINISHED'),
  requestId: z.string().min(1),
  outcome: z.discriminatedUnion('ok', [
    z.strictObject({ok: z.literal(true)}),
    z.strictObject({ok: z.literal(false), message: z.string()}),
  ]),
})

export type McpSignInFinished = z.infer<typeof McpSignInFinishedMessage>
