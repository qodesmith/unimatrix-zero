import {z} from 'zod'

export const MCP_SERVER_NAME_MAX_LENGTH = 100

const ID_MAX_LENGTH = 40

/**
 * Passed to both vendors as the server's name, so it names the server's tools
 * (`mcp__<id>__<tool>`) and its sign-in. Fixed once made, whatever the entry is
 * renamed to. No `_`: two in a row would split a tool's name in the wrong
 * place, and no vendor's own server (`codex_apps`, `claude_ai_…`) can share it.
 */
export const McpServerIdSchema = z
  .string()
  .max(ID_MAX_LENGTH)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u)

export const McpServerUrlSchema = z.url({protocol: /^https?$/u})

const ValuesSchema = z.record(z.string().min(1), z.string())

export const McpTransportSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('stdio'),
    command: z.string().trim().min(1),
    args: z.array(z.string()),
    env: ValuesSchema,
  }),
  z.strictObject({
    type: z.literal('http'),
    url: McpServerUrlSchema,
    headers: ValuesSchema,
  }),
  /** Claude alone: Codex takes no SSE server. */
  z.strictObject({
    type: z.literal('sse'),
    url: McpServerUrlSchema,
    headers: ValuesSchema,
  }),
])

export type McpTransport = z.infer<typeof McpTransportSchema>

export const McpServerNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(MCP_SERVER_NAME_MAX_LENGTH)

export const McpServerDraftSchema = z.strictObject({
  name: McpServerNameSchema,
  transport: McpTransportSchema,
})

export type McpServerDraft = z.infer<typeof McpServerDraftSchema>

export const McpServerEntrySchema = McpServerDraftSchema.extend({
  id: McpServerIdSchema,
  onInNewTrees: z.boolean(),
})

export type McpServerEntry = z.infer<typeof McpServerEntrySchema>

export const McpServerLibrarySchema = z.strictObject({
  entries: z.array(McpServerEntrySchema),
})

export type McpServerLibrary = z.infer<typeof McpServerLibrarySchema>

/** A local server whose command names a program the login shell's `PATH` lacks. */
export const McpMissingProgramSchema = z.strictObject({
  serverId: McpServerIdSchema,
  program: z.string().min(1),
})

export type McpMissingProgram = z.infer<typeof McpMissingProgramSchema>

/** What a Reply's vendor program is given for one server switched on. */
export const McpServerConfigSchema = z.strictObject({
  id: McpServerIdSchema,
  transport: McpTransportSchema,
})

export type McpServerConfig = z.infer<typeof McpServerConfigSchema>

export const McpImportSourceSchema = z.enum(['claude-code', 'codex'])

export type McpImportSource = z.infer<typeof McpImportSourceSchema>

/** A part of the user's own definition the library can't hold. */
export const McpDroppedSchema = z.strictObject({
  server: z.string(),
  what: z.string().min(1),
})

export type McpDropped = z.infer<typeof McpDroppedSchema>

export const McpImportResultSchema = z.strictObject({
  servers: z.array(McpServerDraftSchema),
  dropped: z.array(McpDroppedSchema),
  /** The file read, or null when the user has none. */
  file: z.string().min(1).nullable(),
})

export type McpImportResult = z.infer<typeof McpImportResultSchema>

function slugOf(name: string) {
  const slug = name
    .normalize('NFKD')
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, '-')
    .replaceAll(/^-+|-+$/gu, '')
    .slice(0, ID_MAX_LENGTH - 3)
    .replace(/-+$/u, '')

  return slug === '' ? 'server' : slug
}

/** A new entry's id, from its name, never one in `taken`. */
export function newMcpServerId(name: string, taken: ReadonlySet<string>) {
  const slug = slugOf(name)

  for (let n = 1; ; n++) {
    const id = n === 1 ? slug : `${slug}-${n}`

    if (!taken.has(id)) return id
  }
}
