import type {McpServerConfig} from '@uz/contract/mcp-servers'

import {listenLocally} from '#modules/test-proxy/main'
import http from 'node:http'
import {z} from 'zod'

export const OAUTH_MCP_SERVER_ID = 'oauth-tools'

const CODE = 'fake-code'

export const ACCESS_TOKEN = 'fake-access-token'

const PEEK_WORD = 'OSPREY'

interface Served {
  base: string
  /** The tools called with the token, in order. */
  calls: string[]
}

const RpcSchema = z.looseObject({
  id: z.union([z.string(), z.number()]).optional(),
  method: z.string(),
  params: z
    .looseObject({
      protocolVersion: z.string().optional(),
      name: z.string().optional(),
    })
    .optional(),
})

const TOOLS = [
  {
    name: 'peek',
    inputSchema: {type: 'object'},
    annotations: {readOnlyHint: true},
  },
]

function json(
  response: http.ServerResponse,
  status: number,
  body: string,
  headers: http.OutgoingHttpHeaders = {}
) {
  response.writeHead(status, {'content-type': 'application/json', ...headers})
  response.end(body)
}

async function bodyOf(request: http.IncomingMessage) {
  let body = ''

  for await (const chunk of request) body += String(chunk)

  return body
}

function metadata(base: string) {
  return {
    issuer: base,
    authorization_endpoint: `${base}/authorize`,
    token_endpoint: `${base}/token`,
    registration_endpoint: `${base}/register`,
    response_types_supported: ['code'],
    code_challenge_methods_supported: ['S256'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_methods_supported: ['none'],
  }
}

function authorize(url: URL, response: http.ServerResponse) {
  const redirect = new URL(url.searchParams.get('redirect_uri') ?? '')
  redirect.searchParams.set('code', CODE)
  redirect.searchParams.set('state', url.searchParams.get('state') ?? '')
  response.writeHead(302, {location: redirect.toString()})
  response.end()
}

function answerRpc(
  body: string,
  response: http.ServerResponse,
  calls: string[]
) {
  const {id, method, params} = RpcSchema.parse(JSON.parse(body))

  if (id === undefined) {
    response.writeHead(202)
    response.end()

    return
  }

  if (method === 'tools/call' && params?.name) calls.push(params.name)

  const result =
    method === 'initialize'
      ? {
          protocolVersion: params?.protocolVersion ?? '2025-06-18',
          capabilities: {tools: {}},
          serverInfo: {name: OAUTH_MCP_SERVER_ID, version: '1.0.0'},
        }
      : method === 'tools/list'
        ? {tools: TOOLS}
        : method === 'tools/call'
          ? {content: [{type: 'text', text: PEEK_WORD}]}
          : null

  json(
    response,
    200,
    JSON.stringify(
      result
        ? {jsonrpc: '2.0', id, result}
        : {
            jsonrpc: '2.0',
            id,
            error: {code: -32601, message: 'Unknown method.'},
          }
    )
  )
}

function mcp(
  request: http.IncomingMessage,
  body: string,
  response: http.ServerResponse,
  {base, calls}: Served
) {
  if (request.headers.authorization !== `Bearer ${ACCESS_TOKEN}`) {
    json(response, 401, JSON.stringify({error: 'unauthorized'}), {
      'www-authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource"`,
    })

    return
  }

  if (request.method !== 'POST') {
    response.writeHead(405)
    response.end()

    return
  }

  answerRpc(body, response, calls)
}

function route(
  request: http.IncomingMessage,
  body: string,
  response: http.ServerResponse,
  {base, calls}: Served
) {
  const url = new URL(request.url ?? '/', base)
  const {pathname} = url

  if (pathname.startsWith('/.well-known/oauth-protected-resource')) {
    json(
      response,
      200,
      JSON.stringify({resource: `${base}/mcp`, authorization_servers: [base]})
    )
  } else if (pathname.startsWith('/.well-known/')) {
    json(response, 200, JSON.stringify(metadata(base)))
  } else if (pathname === '/register') {
    json(
      response,
      201,
      JSON.stringify({
        ...z.looseObject({}).parse(JSON.parse(body || '{}')),
        client_id: 'fake-client',
        token_endpoint_auth_method: 'none',
      })
    )
  } else if (pathname === '/authorize') {
    authorize(url, response)
  } else if (pathname === '/token') {
    json(
      response,
      200,
      JSON.stringify({
        access_token: ACCESS_TOKEN,
        token_type: 'Bearer',
        expires_in: 3600,
        refresh_token: 'fake-refresh-token',
      })
    )
  } else if (pathname === '/mcp') {
    mcp(request, body, response, {base, calls})
  } else {
    response.writeHead(404)
    response.end()
  }
}

/** Answers 401 until a request carries the token `/token` gives for any code. */
export async function startOAuthMcpServer() {
  let base = ''
  const calls: string[] = []

  const server = http.createServer((request, response) => {
    void bodyOf(request).then(body =>
      route(request, body, response, {base, calls})
    )
  })

  base = await listenLocally(server)
  const url = `${base}/mcp`

  return {
    url,
    config: {
      id: OAUTH_MCP_SERVER_ID,
      transport: {type: 'http', url, headers: {}},
    } satisfies McpServerConfig,
    /** The tools called with the token, in order. */
    calls,
    async close() {
      server.closeAllConnections()
      await new Promise(resolve => {
        server.close(resolve)
      })
    },
  }
}

export async function actAsBrowser(page: string) {
  const authorized = await fetch(page, {redirect: 'manual'})
  const callback = authorized.headers.get('location')

  if (!callback) throw new Error('The sign-in page sent the browser nowhere.')

  const answered = await fetch(callback)

  if (!answered.ok) {
    throw new Error(`The vendor program answered ${answered.status}.`)
  }
}
