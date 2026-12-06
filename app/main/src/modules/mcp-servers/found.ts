import type {McpTransport} from '@uz/contract/mcp-servers'

import {z} from 'zod'

/** One server in the user's file, before the library's schema checks it. */
export interface ServerFound {
  transport: McpTransport | null
  /** What the library can't hold, in words a non-developer can read. */
  dropped: string[]
}

export const ValuesSchema = z.record(z.string(), z.string())

export function wholeServer(why: string): ServerFound {
  return {transport: null, dropped: [`The whole server: ${why}`]}
}

export function notSet(name: string) {
  return `The value of ${name}, which your login shell doesn’t set`
}

/** Every key the app doesn't use, in the file's order. */
export function unusedKeys(
  keys: string[],
  used: ReadonlySet<string>,
  words: Readonly<Record<string, string>>
) {
  return keys.flatMap(key =>
    used.has(key) ? [] : [words[key] ?? `Its “${key}” setting`]
  )
}
