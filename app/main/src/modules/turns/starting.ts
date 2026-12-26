import type {
  ClaimedWorkingCopy,
  ReadyWorkingCopy,
} from '#modules/tree-files/main'
import type {createInFlight} from './in-flight'
import type {HostThread} from './thread'
import type {ToolLibraries, TurnsDeps} from './types'
import type {ReplyRequest} from '@uz/contract/host'
import type {PermissionMode} from '@uz/contract/permissions'
import type {ModelChoice, ProviderId} from '@uz/contract/providers'
import type {TreeSystemPrompt} from '@uz/contract/system-prompts'
import type {Reply} from '@uz/contract/turns'

import {withAppSections} from '#modules/tree-files/main'
import {treeGrants} from '#modules/trees/main'
import {PROVIDER_NAMES} from '@uz/contract/providers'
import {randomUUID} from 'node:crypto'

import {
  savedReply,
  systemPromptChanged,
  treeLinkedFolder,
  treeTools,
} from './rows'
import {hostUserEdit} from './thread'

/** What send and Retry each work out their own way. */
interface StartingReply {
  treeId: string
  replyId: string
  model: ModelChoice
  text: string
  systemPrompt: TreeSystemPrompt
  /** The mode saved on the Reply, never read again: the Tree's can change. */
  permissionMode: PermissionMode
  session: ReplyRequest['session']
  hostThread: HostThread
  copy: ClaimedWorkingCopy
}

interface Waiting {
  systemPromptText: string
  copy: ClaimedWorkingCopy
}

type Unsent = Omit<ReplyRequest, 'systemPrompt' | keyof ToolLibraries>

type InFlight = ReturnType<typeof createInFlight>

export function createStarting({
  db,
  hosts,
  inFlight,
  platform,
  toolLibrariesFor,
  vendorProgramFor,
  compactionSettingsFor,
  sandboxFolders,
  attachmentDirs,
}: Pick<
  TurnsDeps,
  | 'db'
  | 'hosts'
  | 'platform'
  | 'toolLibrariesFor'
  | 'vendorProgramFor'
  | 'compactionSettingsFor'
  | 'sandboxFolders'
  | 'attachmentDirs'
> & {inFlight: InFlight}) {
  const hiddenFolders = [...sandboxFolders.hiddenFolders, attachmentDirs.store]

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

  /**
   * Call once the Reply's row is saved: `systemPromptChanged` reads the
   * session's first Reply, which can be the one a Retry just reset.
   */
  function startReply({
    treeId,
    replyId,
    model: {provider, model},
    text,
    systemPrompt,
    permissionMode,
    session,
    hostThread: {thread, subagentIds, attachments, attachmentFolders},
    copy,
  }: StartingReply): Reply {
    return startOnHost(
      provider,
      {
        treeId,
        replyId,
        model,
        prompt: {text, attachments, messageId: randomUUID()},
        vendorProgram: vendorProgramFor(provider),
        workingCopy: copy.folder,
        session,
        thread,
        subagentIds,
        compactionSettings: compactionSettingsFor(provider),
        systemPromptChanged: systemPromptChanged(db, provider, session, {
          systemPromptId: systemPrompt.id,
          workingCopyId: copy.id,
          permissionMode,
        }),
        tools: treeTools(db, treeId),
        permissionMode,
        ...sandboxFolders,
        ...treeLinkedFolder(db, treeId),
        hiddenFolders,
        attachmentFolders,
        grants: treeGrants(db, treeId),
      },
      {systemPromptText: systemPrompt.text, copy}
    )
  }

  return {startReply}
}
