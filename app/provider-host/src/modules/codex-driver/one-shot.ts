import type {SessionStoreClient} from '#modules/session-store/main'
import type {AppServer} from './app-server'
import type {Notification} from './wire'
import type {OneShotRequest, SignInRequest} from '@uz/contract/host'

import {createInbox} from '#modules/inbox/main'

import {writeSessionBack} from './rollouts'
import {AgentMessageItemSchema} from './wire'

/**
 * Each tool a thread's `config` can take away. The Model's own entry keeps
 * `apply_patch`, which the read-only Sandbox refuses when nothing may ask.
 */
const NO_TOOLS = {
  web_search: 'disabled',
  'agents.enabled': false,
  'skills.bundled.enabled': false,
  'features.plugins': false,
  'features.apps': false,
  'features.shell_tool': false,
  'features.view_image': false,
  'features.sleep_tool': false,
  'features.goals': false,
  'features.image_generation': false,
}

const STOPPED = 'ChatGPT stopped before it answered.'

type OneShotServer = Pick<AppServer, 'request' | 'listen' | 'close' | 'exited'>

export interface CodexOneShotDeps {
  /** An app-server of the One-shot's own, closed once it ends. */
  open: (vendorProgram: SignInRequest) => Promise<OneShotServer>
  store: SessionStoreClient
}

/** Ephemeral: Codex writes the thread no rollout, so nothing of it is kept. */
async function openThread(
  server: OneShotServer,
  store: SessionStoreClient,
  {model, vendorProgram: {configDir}, fork}: OneShotRequest
) {
  const settings = {
    cwd: configDir,
    model,
    approvalPolicy: 'never',
    sandbox: 'read-only',
    config: NO_TOOLS,
    ephemeral: true,
  } as const

  if (!fork) return (await server.request('thread/start', settings)).thread.id

  await writeSessionBack(
    server,
    store,
    {
      codexHome: configDir,
      threadId: fork.sessionId,
      subagentIds: fork.subagentIds,
    },
    {rewind: false}
  )

  const forked = await server.request('thread/fork', {
    threadId: fork.sessionId,
    lastTurnId: fork.messageId,
    ...settings,
    excludeTurns: true,
  })

  return forked.thread.id
}

type Heard = Notification | {method: 'exited'}

async function answerOf(
  server: OneShotServer,
  threadId: string,
  prompt: string,
  onText: (delta: string) => void
) {
  const inbox = createInbox<Heard>()
  const unlisten = server.listen(notification => inbox.push(notification))
  void server.exited.then(() => inbox.push({method: 'exited'}))
  let answer = ''

  try {
    await server.request('turn/start', {
      threadId,
      input: [{type: 'text', text: prompt, text_elements: []}],
    })

    for (;;) {
      const heard = await inbox.next()

      if (heard.method === 'exited') throw new Error(STOPPED)

      if (heard.method === 'item/agentMessage/delta') {
        onText(heard.params.delta)
      }

      if (heard.method === 'item/completed') {
        const message = AgentMessageItemSchema.safeParse(heard.params.item)

        if (message.success) answer = message.data.text
      }

      if (heard.method === 'turn/completed') {
        const {status, error} = heard.params.turn

        if (status === 'completed') return answer

        throw new Error(error?.message ?? STOPPED)
      }
    }
  } finally {
    unlisten()
  }
}

export async function runCodexOneShot(
  deps: CodexOneShotDeps,
  request: OneShotRequest,
  signal: AbortSignal,
  onText: (delta: string) => void = () => undefined
): Promise<string> {
  const server = await deps.open(request.vendorProgram)

  function close() {
    void server.close()
  }

  signal.addEventListener('abort', close)

  try {
    if (signal.aborted) throw new Error(STOPPED)

    const threadId = await openThread(server, deps.store, request)

    try {
      return await answerOf(server, threadId, request.prompt, onText)
    } finally {
      await server
        .request('thread/unsubscribe', {threadId})
        .catch(() => undefined)
    }
  } finally {
    signal.removeEventListener('abort', close)
    await server.close()
  }
}
