import type {Database} from '#modules/database/main'
import type {
  ClaimedWorkingCopy,
  ReadyWorkingCopy,
} from '#modules/tree-files/main'
import type {createInFlight} from './in-flight'
import type {ReplyHosts} from './main'
import type {ReplyRequest} from '@uz/contract/host'
import type {ProviderId} from '@uz/contract/providers'
import type {Reply} from '@uz/contract/turns'

import {withAppSections} from '#modules/tree-files/main'
import {PROVIDER_NAMES} from '@uz/contract/providers'

import {savedReply} from './rows'
import {hostUserEdit} from './thread'

interface Waiting {
  systemPromptText: string
  copy: ClaimedWorkingCopy
}

type Unsent = Omit<ReplyRequest, 'systemPrompt'>

type InFlight = ReturnType<typeof createInFlight>

/** A Reply's request waits for its Working copy, whose files section it sends. */
export function createStarting({
  db,
  hosts,
  inFlight,
  platform,
}: {
  db: Database
  hosts: ReplyHosts
  inFlight: InFlight
  platform: NodeJS.Platform
}) {
  function sendToHost(provider: ProviderId, request: ReplyRequest) {
    try {
      hosts.send(provider, {type: 'reply.start', request})
    } catch {
      inFlight.fail(request.replyId, {
        code: 'host-unreachable',
        message: `${PROVIDER_NAMES[provider]} could not be reached.`,
      })
    }
  }

  function sendWith(
    provider: ProviderId,
    request: Unsent,
    text: string,
    {notes, userEdit}: ReadyWorkingCopy
  ) {
    sendToHost(provider, {
      ...request,
      prompt: {...request.prompt, ...hostUserEdit(userEdit)},
      systemPrompt: withAppSections(text, notes, {
        platform,
        permissionMode: request.permissionMode,
      }),
    })
  }

  async function sendAfter(
    provider: ProviderId,
    request: Unsent,
    {systemPromptText, copy}: Waiting
  ) {
    let working: ReadyWorkingCopy

    try {
      working = await copy.ready
    } catch (error: unknown) {
      inFlight.fail(request.replyId, {
        code: 'working-copy-failed',
        message: error instanceof Error ? error.message : String(error),
      })

      return
    }

    if (inFlight.writer(request.treeId, request.replyId)) {
      sendWith(provider, request, systemPromptText, working)
    }
  }

  function startOnHost(
    provider: ProviderId,
    request: Unsent,
    waiting: Waiting
  ): Reply {
    const {ready} = waiting.copy

    inFlight.track(provider, request)

    if (ready instanceof Promise) void sendAfter(provider, request, waiting)
    else sendWith(provider, request, waiting.systemPromptText, ready)

    return savedReply(db, request.replyId)
  }

  return {startOnHost}
}
