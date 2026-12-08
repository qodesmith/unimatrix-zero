import type {Database} from '#modules/database/main'
import type {
  ClaimedWorkingCopy,
  ReadyWorkingCopy,
} from '#modules/tree-files/main'
import type {createInFlight} from './in-flight'
import type {ReplyHosts} from './types'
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

type ToolLibraries = Pick<ReplyRequest, 'skills' | 'skillRoots' | 'mcpServers'>

/** Read once the Working copy is filled, as its own Skills are in it. */
export type ToolLibrariesFor = (
  treeId: string,
  workingCopy: string
) => ToolLibraries

type Unsent = Omit<ReplyRequest, 'systemPrompt' | keyof ToolLibraries>

type InFlight = ReturnType<typeof createInFlight>

export function createStarting({
  db,
  hosts,
  inFlight,
  platform,
  toolLibrariesFor,
}: {
  db: Database
  hosts: ReplyHosts
  inFlight: InFlight
  platform: NodeJS.Platform
  toolLibrariesFor: ToolLibrariesFor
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
      ...toolLibrariesFor(request.treeId, request.workingCopy),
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
