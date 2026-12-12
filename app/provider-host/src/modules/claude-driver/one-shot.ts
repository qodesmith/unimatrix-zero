import type {SessionStoreClient} from '#modules/session-store/main'
import type {
  Options,
  SDKMessage,
  SDKPartialAssistantMessage,
  SDKResultError,
  SDKResultSuccess,
} from '@anthropic-ai/claude-agent-sdk'
import type {OneShotRequest} from '@uz/contract/host'

import {setTimeout as delay} from 'node:timers/promises'

import {claudeEnvironment} from './environment'
import {CLOSE_TIMEOUT_MS} from './session'
import {appSessionStore, projectKeyOf, underOneKey} from './transcripts'

export type OneShotMessage =
  | {type: Exclude<SDKMessage['type'], 'result' | 'stream_event'>}
  | Pick<SDKPartialAssistantMessage, 'type' | 'event'>
  | Pick<SDKResultSuccess, 'type' | 'subtype' | 'is_error' | 'result'>
  | Pick<SDKResultError, 'type' | 'subtype' | 'errors'>

export type OneShotQuery = (params: {
  prompt: string
  options: Options
}) => AsyncGenerator<OneShotMessage, void> & {close(): void}

type Running = ReturnType<OneShotQuery>

function textIn(message: OneShotMessage) {
  if (message.type !== 'stream_event' || !('event' in message)) return ''

  const {event} = message

  return event.type === 'content_block_delta' &&
    event.delta.type === 'text_delta'
    ? event.delta.text
    : ''
}

/** Leaves `running` open: leaving a `for await` early would close it. */
async function resultOf(running: Running, onText: (delta: string) => void) {
  for (;;) {
    const step = await running.next()

    if (step.done) throw new Error('Claude ended without an answer.')

    if (step.value.type === 'result') return step.value

    const delta = textIn(step.value)

    if (delta) onText(delta)
  }
}

/** Waits for `claude` to exit by itself, as it may be refreshing its token. */
async function closeOnExit(running: Running) {
  const stuck = new AbortController()

  const exited = await Promise.race([
    (async () => {
      for await (const _ of running);
    })()
      .then(() => true)
      .catch(() => true),
    delay(CLOSE_TIMEOUT_MS, false, {signal: stuck.signal}),
  ])

  stuck.abort()

  if (!exited) running.close()
}

/**
 * Loads the session from the app's copy and keeps nothing of the fork: the SDK
 * refuses `persistSession: false` with a store, and writes its transcript in a
 * temporary config folder it removes once `claude` exits.
 */
function forkOptions(
  store: SessionStoreClient,
  configDir: string,
  fork: NonNullable<OneShotRequest['fork']>
): Options {
  const appCopy = appSessionStore(
    underOneKey(store, projectKeyOf(configDir)),
    fork.servedThrough
  )

  return {
    resume: fork.sessionId,
    forkSession: true,
    resumeSessionAt: fork.messageId,
    sessionStore: {...appCopy, append: async () => undefined},
  }
}

export async function runClaudeOneShot(
  deps: {
    query: OneShotQuery
    env: NodeJS.ProcessEnv
    store: SessionStoreClient
  },
  {model, prompt, vendorProgram: {program, configDir}, fork}: OneShotRequest,
  signal: AbortSignal,
  onText: (delta: string) => void = () => undefined
): Promise<string> {
  if (!program) throw new Error('The manifest names no Claude program.')

  const running = deps.query({
    prompt,
    options: {
      pathToClaudeCodeExecutable: program.path,
      env: claudeEnvironment(deps.env, configDir),
      cwd: configDir,
      settingSources: [],
      settings: {autoMemoryEnabled: false},
      tools: [],
      strictMcpConfig: true,
      mcpServers: {},
      ...(fork
        ? forkOptions(deps.store, configDir, fork)
        : {persistSession: false}),
      maxTurns: 1,
      // Else an `@path` quoted from a Prompt or Reply is read in as a file.
      verbatimPrompts: true,
      includePartialMessages: true,
      model,
    },
  })

  function close() {
    running.close()
  }

  signal.addEventListener('abort', close)

  try {
    const result = await resultOf(running, onText)

    if (result.subtype === 'success' && !result.is_error) return result.result

    throw new Error(
      result.subtype === 'success' ? result.result : result.errors.join(' ')
    )
  } finally {
    signal.removeEventListener('abort', close)
    await closeOnExit(running)
  }
}
