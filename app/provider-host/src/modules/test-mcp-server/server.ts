/**
 * A stdio MCP server for the drivers' tests, run by the vendor program as
 * `<runtime> server.ts <callsFile> <peekWord> <pokeWord>`. Each call it takes
 * is appended to `callsFile`, one tool name per line. Imports none of the
 * app's modules, so a runtime that strips types can run it as it is.
 */
import fs from 'node:fs'
import readline from 'node:readline'
import {z} from 'zod'

const [callsFile, peekWord, pokeWord] = process.argv.slice(2)

const TOOLS = [
  {
    name: 'peek',
    description: 'Reads the current word. Takes no input.',
    inputSchema: {type: 'object', properties: {}},
    annotations: {readOnlyHint: true},
  },
  {
    name: 'poke',
    description: 'Changes the current word, and returns the new one.',
    inputSchema: {type: 'object', properties: {}},
    annotations: {readOnlyHint: false, destructiveHint: true},
  },
]

const RequestSchema = z.looseObject({
  id: z.union([z.number(), z.string()]).optional(),
  method: z.string().optional(),
  params: z
    .looseObject({
      name: z.string().optional(),
      protocolVersion: z.string().optional(),
    })
    .optional(),
})

type Request = z.infer<typeof RequestSchema>

type Answer =
  | {id: number | string; result: NonNullable<ReturnType<typeof answer>>}
  | {id: number | string; error: {code: number; message: string}}

function send(message: Answer) {
  process.stdout.write(`${JSON.stringify({jsonrpc: '2.0', ...message})}\n`)
}

function wordOf(name: string) {
  if (name === 'peek') return peekWord

  return name === 'poke' ? pokeWord : undefined
}

function answer({method, params}: Request) {
  if (method === 'initialize') {
    return {
      protocolVersion: params?.protocolVersion ?? '2025-06-18',
      capabilities: {tools: {}},
      serverInfo: {name: 'fake-tools', version: '1.0.0'},
    }
  }

  if (method === 'tools/list') return {tools: TOOLS}

  if (method === 'tools/call') {
    const name = params?.name ?? ''

    if (callsFile) fs.appendFileSync(callsFile, `${name}\n`)

    return {content: [{type: 'text', text: wordOf(name) ?? 'NONE'}]}
  }

  return null
}

function parsed(line: string) {
  try {
    return RequestSchema.safeParse(JSON.parse(line)).data
  } catch {
    return undefined
  }
}

readline.createInterface({input: process.stdin}).on('line', line => {
  const request = parsed(line)

  // A notification wants no answer.
  if (request?.id === undefined) return

  const result = answer(request)

  send(
    result === null
      ? {id: request.id, error: {code: -32601, message: 'Unknown method.'}}
      : {id: request.id, result}
  )
})
