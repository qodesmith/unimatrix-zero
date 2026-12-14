import type {SessionStoreClient} from '#modules/session-store/main'
import type {AppServer} from './app-server'
import type {ResponseItem} from './protocol/ResponseItem'
import type {LoadedThread, ThreadConfig} from './threads'
import type {ParamsOf} from './wire'
import type {ProviderDriver, ReplyRequest, Thread} from '@uz/contract/host'
import type {SandboxAvailability} from '@uz/contract/providers'

import {RequestRefused} from '#modules/failures/main'
import {earlierPrompted} from '#modules/prompt-content/main'
import {explainingLabels, replyText} from '#modules/thread-replay/main'

import {messageContent, read} from './input'
import {writeSessionBack} from './rollouts'
import {isSandboxed, loadThread} from './threads'

type CutRequest = Parameters<ProviderDriver['cutSession']>[0]

const SESSION_LOST = /no rollout found for thread id/

export interface Opened {
  thread: LoadedThread
  dropped: boolean
  replay: boolean
  rebuilt: boolean
}

export type Restored = Omit<Opened, 'replay' | 'rebuilt'>

type Asking = Pick<
  ParamsOf<'turn/start'>,
  'approvalPolicy' | 'approvalsReviewer'
>

// Every mode but Full access names its Reviewer: a turn's choice holds for
// its thread from then on (ADR 0022).
function modeAskingOf({permissionMode}: ReplyRequest): Asking {
  switch (permissionMode) {
    case 'full-access':
      return {approvalPolicy: 'never'}
    case 'auto':
      return {approvalPolicy: 'on-request', approvalsReviewer: 'auto_review'}
    case 'auto-accept-edits':
      return {approvalPolicy: 'on-request', approvalsReviewer: 'user'}
    case 'supervised':
      return {approvalPolicy: 'untrusted', approvalsReviewer: 'user'}
    default:
      throw new Error('Unknown Permission mode.')
  }
}

// Where the Sandbox can't run, `on-request` has nothing to ask about, and
// losing the Sandbox must not also remove the cards (ADR 0018).
function askingOf(request: ReplyRequest, sandbox: SandboxAvailability): Asking {
  const asking = modeAskingOf(request)

  return request.permissionMode === 'full-access' || sandbox.available
    ? asking
    : {...asking, approvalPolicy: 'untrusted'}
}

// A `sandbox` here would replace the profile in the thread's `config`.
function threadAccessOf(request: ReplyRequest, sandbox: SandboxAvailability) {
  const asking = askingOf(request, sandbox)

  return isSandboxed(request, sandbox)
    ? asking
    : ({sandbox: 'danger-full-access', ...asking} as const)
}

/**
 * A `sandboxPolicy` replaces the thread's profile for good, so a sandboxed turn
 * sends none.
 */
export function turnAccessOf(
  request: ReplyRequest,
  sandbox: SandboxAvailability
) {
  return {
    cwd: request.workingCopy,
    ...askingOf(request, sandbox),
    ...(isSandboxed(request, sandbox)
      ? {}
      : {sandboxPolicy: {type: 'dangerFullAccess'}}),
  } satisfies Omit<ParamsOf<'turn/start'>, 'threadId' | 'input'>
}

export function settingsOf(
  request: ReplyRequest,
  sandbox: SandboxAvailability
) {
  return {
    cwd: request.workingCopy,
    ...threadAccessOf(request, sandbox),
    model: request.model,
    developerInstructions:
      explainingLabels(request.systemPrompt, request.thread) || null,
  } satisfies ParamsOf<'thread/start'>
}

export interface Opening {
  server: Pick<AppServer, 'request'>
  threads: Map<string, LoadedThread>
  sandbox: SandboxAvailability
  config: ThreadConfig
}

function replied(text: string) {
  return {
    type: 'message',
    role: 'assistant',
    content: [{type: 'output_text', text}],
  } satisfies ResponseItem
}

async function itemsOf(thread: Thread) {
  const turns = await Promise.all(
    thread.map(async exchange => {
      const reply = replyText(exchange)

      const prompt = {
        type: 'message',
        role: 'user',
        content: messageContent(
          await read(
            earlierPrompted({
              text: exchange.prompt,
              attachments: exchange.attachments,
              userEdit: exchange.userEdit,
            })
          )
        ),
      } satisfies ResponseItem

      return [prompt, ...(reply === '' ? [] : [replied(reply)])]
    })
  )

  return turns.flat()
}

async function injectThread(
  server: Opening['server'],
  threadId: string,
  items: Awaited<ReturnType<typeof itemsOf>>
) {
  try {
    await server.request('thread/inject_items', {threadId, items})

    return true
  } catch (error) {
    if (!(error instanceof RequestRefused)) throw error

    return false
  }
}

async function newThread(
  {server, threads, sandbox, config}: Opening,
  request: ReplyRequest
): Promise<Opened> {
  const settings = settingsOf(request, sandbox)
  const items = await itemsOf(request.thread)

  async function open() {
    return loadThread(
      threads,
      await server.request('thread/start', {...settings, config}),
      [],
      config
    )
  }

  const thread = await open()

  if (request.thread.length === 0) {
    return {thread, dropped: false, replay: false, rebuilt: false}
  }

  if (await injectThread(server, thread.id, items)) {
    return {thread, dropped: false, replay: false, rebuilt: true}
  }

  threads.delete(thread.id)

  return {thread: await open(), dropped: false, replay: true, rebuilt: true}
}

/**
 * The one way a session is rebuilt from its Thread (ADR 0001). Null `restore`:
 * no session.
 */
export async function openThread(
  opening: Opening,
  request: ReplyRequest,
  restore: (() => Promise<Restored>) | null
): Promise<Opened> {
  if (!restore) return newThread(opening, request)

  try {
    return {...(await restore()), replay: false, rebuilt: false}
  } catch (error) {
    const lost =
      error instanceof RequestRefused && SESSION_LOST.test(error.message)

    if (request.thread.length === 0 || !lost) throw error

    return newThread(opening, request)
  }
}

export async function resumeForCut(
  {server, threads}: Pick<Opening, 'server' | 'threads'>,
  store: SessionStoreClient,
  {session: {sessionId: id, messageId}, subagentIds, vendorProgram}: CutRequest
) {
  const {configDir} = vendorProgram

  await writeSessionBack(
    server,
    store,
    {codexHome: configDir, threadId: id, subagentIds},
    {rewind: false}
  )

  const opened = await server.request('thread/resume', {
    threadId: id,
    cwd: configDir,
    sandbox: 'read-only',
    approvalPolicy: 'never',
    config: {},
    excludeTurns: true,
  })

  return loadThread(
    threads,
    opened,
    messageId === null ? [] : [messageId],
    null
  )
}
