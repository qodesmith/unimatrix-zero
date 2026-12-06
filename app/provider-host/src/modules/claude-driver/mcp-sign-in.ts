import type {QueryFn} from './session'
import type {
  McpServerStatus,
  Query,
  SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk'
import type {McpSignInRequest, SignInRequest} from '@uz/contract/host'
import type {McpServerConfig} from '@uz/contract/mcp-servers'

import fs from 'node:fs'
import path from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {z} from 'zod'

import {claudeReplyEnvironment} from './environment'
import {mcpServersOf} from './options'

export const MCP_SIGN_IN_TIMEOUT_MS = 10 * 60 * 1000

export const POLL_MS = 500

/**
 * After a 401 a fresh `claude` skips the server as needing a sign-in for 15
 * minutes, whatever tokens it holds by then.
 */
const NEEDS_AUTH_CACHE = 'mcp-needs-auth-cache.json'

const TIMED_OUT = 'The sign-in took too long. Try again.'

const CANCELED = 'The sign-in was canceled.'

const NOT_SIGNED_IN = 'Claude couldn’t finish signing in to this server.'

/** `claude` 2.1.307's answer to `mcp_authenticate`, which the SDK leaves out. */
const AuthenticateAnswerSchema = z.looseObject({
  authUrl: z.url().optional(),
  requiresUserAction: z.boolean().optional(),
})

interface McpAuthenticating {
  // oxlint-disable-next-line anti-slop/no-unknown-returns -- the SDK's types leave this method out: AuthenticateAnswerSchema parses what it gives
  mcpAuthenticate(serverName: string): Promise<unknown>
}

/** A failure told in words the user can act on. */
class SignInError extends Error {}

/** The SDK has the method, though its types leave it out. */
function canAuthenticate(running: Query): running is Query & McpAuthenticating {
  return (
    'mcpAuthenticate' in running &&
    typeof running.mcpAuthenticate === 'function'
  )
}

export interface McpSignInDeps {
  query: QueryFn
  env: NodeJS.ProcessEnv
  timeoutMs: number
  pollMs?: number
}

interface Signing {
  running: Query
  id: string
  pollMs: number
  signal: AbortSignal
}

async function statusOf({running, id}: Signing) {
  const servers = await running.mcpServerStatus()

  return servers.find(server => server.name === id) ?? null
}

function failure(server: McpServerStatus | null) {
  return new SignInError(
    server?.error
      ? `Claude couldn’t reach this server: ${server.error}`
      : 'Claude couldn’t reach this server.'
  )
}

/** Waits out `pending`, as `claude` connects. */
async function settled(signing: Signing) {
  for (;;) {
    const server = await statusOf(signing)

    if (server?.status !== 'pending') return server

    await delay(signing.pollMs, undefined, {signal: signing.signal})
  }
}

async function connected(signing: Signing) {
  for (;;) {
    const server = await statusOf(signing)

    if (server?.status === 'connected') return

    if (server?.status === 'failed') throw failure(server)

    await delay(signing.pollMs, undefined, {signal: signing.signal})
  }
}

async function authenticate(signing: Signing, openPage: (url: string) => void) {
  const {running, id} = signing

  if (!canAuthenticate(running)) throw new SignInError(NOT_SIGNED_IN)

  const answer = AuthenticateAnswerSchema.safeParse(
    await running.mcpAuthenticate(id)
  )

  if (!answer.success) throw new SignInError(NOT_SIGNED_IN)

  const {authUrl, requiresUserAction} = answer.data

  if (authUrl) openPage(authUrl)
  else if (requiresUserAction !== false) throw new SignInError(NOT_SIGNED_IN)
}

/**
 * `claude` gives the page and waits on `localhost` for the browser to come
 * back; nothing marks the end but the server's status.
 */
async function signIn(signing: Signing, openPage: (url: string) => void) {
  const server = await settled(signing)

  if (server?.status === 'connected') return

  if (server?.status !== 'needs-auth') throw failure(server)

  await authenticate(signing, openPage)
  await connected(signing)
}

function limited(signal: AbortSignal, timeoutMs: number) {
  const timeout = AbortSignal.timeout(timeoutMs)
  const either = AbortSignal.any([signal, timeout])

  return {
    signal: either,
    ended: new Promise<never>((_resolve, reject) => {
      function end() {
        reject(new SignInError(timeout.aborted ? TIMED_OUT : CANCELED))
      }

      if (either.aborted) end()
      else either.addEventListener('abort', end, {once: true})
    }),
  }
}

/** Opens a `claude` holding only these servers, with no Prompt. */
export function openWithServers(
  deps: Pick<McpSignInDeps, 'query' | 'env'>,
  servers: McpServerConfig[],
  {program, configDir}: SignInRequest
) {
  if (!program) throw new Error('The manifest names no Claude program.')

  const held = Promise.withResolvers<void>()

  async function* noPrompt(): AsyncGenerator<SDKUserMessage> {
    await held.promise
    yield* []
  }

  const running = deps.query({
    prompt: noPrompt(),
    options: {
      pathToClaudeCodeExecutable: program.path,
      env: claudeReplyEnvironment(deps.env, configDir),
      cwd: configDir,
      settingSources: [],
      settings: {autoMemoryEnabled: false},
      tools: [],
      strictMcpConfig: true,
      mcpServers: mcpServersOf(servers),
      persistSession: false,
    },
  })

  void (async () => {
    for await (const _ of running);
  })().catch(() => undefined)

  return {
    running,
    async close() {
      held.resolve()
      running.close()
      // `close()` returns nothing to wait on; `return()` waits for the exit.
      await running.return().catch(() => undefined)
    },
  }
}

export async function signInToMcpServer(
  deps: McpSignInDeps,
  request: McpSignInRequest,
  openPage: (url: string) => void,
  signal: AbortSignal
): Promise<void> {
  const {server, vendorProgram} = request
  const opened = openWithServers(deps, [server], vendorProgram)
  const limit = limited(signal, deps.timeoutMs)

  const signing = {
    running: opened.running,
    id: server.id,
    pollMs: deps.pollMs ?? POLL_MS,
    signal: limit.signal,
  }

  try {
    await Promise.race([signIn(signing, openPage), limit.ended])
  } catch (error) {
    throw error instanceof SignInError
      ? error
      : new SignInError(NOT_SIGNED_IN, {cause: error})
  } finally {
    await opened.close()
    fs.rmSync(path.join(vendorProgram.configDir, NEEDS_AUTH_CACHE), {
      force: true,
    })
  }
}
