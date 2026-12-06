import type {McpServerDraft, McpTransport} from '@uz/contract/mcp-servers'

import {McpServerDraftSchema} from '@uz/contract/mcp-servers'

export interface Pair {
  name: string
  value: string
}

export interface ServerFields {
  name: string
  kind: McpTransport['type']
  command: string
  /** One argument per line. */
  args: string
  url: string
  env: Pair[]
  headers: Pair[]
}

function pairsOf(values: Record<string, string>) {
  return Object.entries(values).map(([name, value]) => ({name, value}))
}

export function fieldsOf(draft?: McpServerDraft): ServerFields {
  const fields: ServerFields = {
    name: draft?.name ?? '',
    kind: 'stdio',
    command: '',
    args: '',
    url: '',
    env: [],
    headers: [],
  }

  if (!draft) return fields

  const {transport} = draft

  return transport.type === 'stdio'
    ? {
        ...fields,
        command: transport.command,
        args: transport.args.join('\n'),
        env: pairsOf(transport.env),
      }
    : {
        ...fields,
        kind: transport.type,
        url: transport.url,
        headers: pairsOf(transport.headers),
      }
}

function valuesOf(pairs: Pair[]) {
  return Object.fromEntries(
    pairs.flatMap(({name, value}) =>
      name.trim() === '' && value === '' ? [] : [[name.trim(), value]]
    )
  )
}

function transportOf(fields: ServerFields): McpTransport {
  if (fields.kind === 'stdio') {
    return {
      type: 'stdio',
      command: fields.command.trim(),
      args: fields.args
        .split('\n')
        .map(arg => arg.trim())
        .filter(arg => arg !== ''),
      env: valuesOf(fields.env),
    }
  }

  return {
    type: fields.kind,
    url: fields.url.trim(),
    headers: valuesOf(fields.headers),
  }
}

/** The draft the fields make, or null while they don't make one. */
export function draftOf(fields: ServerFields): McpServerDraft | null {
  const parsed = McpServerDraftSchema.safeParse({
    name: fields.name,
    transport: transportOf(fields),
  })

  return parsed.success ? parsed.data : null
}
