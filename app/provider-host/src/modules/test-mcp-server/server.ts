/**
 * A stdio MCP server for the drivers' tests, run by the vendor program as
 * `<runtime> server.ts <callsFile> <peekWord> <pokeWord>`. Each call it takes
 * is appended to `callsFile`, one tool name per line. Imports nothing of the
 * app's, so a runtime that strips types can run it as it is.
 */
import fs from 'node:fs'
import readline from 'node:readline'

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

const WORDS: Record<string, string | undefined> = {
  peek: peekWord,
  poke: pokeWord,
}

function send(message: object) {
  process.stdout.write(`${JSON.stringify({jsonrpc: '2.0', ...message})}\n`)
}

interface Request {
  id?: number | string
  method?: string
  params?: {name?: string; protocolVersion?: string}
}

function answer({id, method, params}: Request) {
  switch (method) {
    case 'initialize':
      return {
        protocolVersion: params?.protocolVersion ?? '2025-06-18',
        capabilities: {tools: {}},
        serverInfo: {name: 'fake-tools', version: '1.0.0'},
      }
    case 'tools/list':
      return {tools: TOOLS}
    case 'tools/call': {
      const name = params?.name ?? ''

      if (callsFile) fs.appendFileSync(callsFile, `${name}\n`)

      return {content: [{type: 'text', text: WORDS[name] ?? 'NONE'}]}
    }
    default:
      return id === undefined ? undefined : null
  }
}

readline.createInterface({input: process.stdin}).on('line', line => {
  let request: Request

  try {
    request = JSON.parse(line) as Request
  } catch {
    return
  }

  if (request.id === undefined) return

  const result = answer(request)

  send(
    result === null
      ? {id: request.id, error: {code: -32601, message: 'Unknown method.'}}
      : {id: request.id, result}
  )
})
