import type {Database} from '#modules/database/main'
import type {ClaimedWorkingCopy, WorkingFolder} from '#modules/tree-files/main'
import type {Continuation} from './continuation'
import type {FinishedReply} from './in-flight'
import type {Writer} from './rows'
import type {AttachmentDirs, ListedModels} from './thread'
import type {Command, CommandResult} from '@uz/contract/commands'
import type {AppEvent} from '@uz/contract/events'
import type {
  HostCommand,
  PromptDropped,
  PromptRecorded,
  ReplyRecorded,
  ReplyRequest,
  SessionCutReport,
  SignInRequest,
} from '@uz/contract/host'
import type {PermissionMode} from '@uz/contract/permissions'
import type {ProviderId} from '@uz/contract/providers'
import type {CompactionSettings} from '@uz/contract/settings'
import type {Reply, ReplyEvent} from '@uz/contract/turns'

import {refuseTooManyImages} from '#modules/attachments/main'
import {schema} from '#modules/database/main'
import {withAppSections} from '#modules/tree-files/main'
import {grantsFor, withGrants} from '@uz/contract/permissions'
import {PROVIDER_NAMES} from '@uz/contract/providers'
import {eq} from 'drizzle-orm'
import {randomUUID} from 'node:crypto'

import {continuation, recovery} from './continuation'
import {
  clearCutOnDrop,
  clearCutOnPrompt,
  clearCutOnReport,
  deleteBelow,
  failedToReplace,
} from './deletion'
import {createInFlight} from './in-flight'
import {
  insertExchange,
  lastModel,
  listTurns,
  resetReply,
  saveGrants,
  savedReply,
  systemPromptChanged,
  treeGrants,
  treeSystemPrompt,
  treeTools,
} from './rows'
import {threadTo, withAttachments} from './thread'

export {PARTIAL_SAVE_MS} from './in-flight'

export type {FinishedReply} from './in-flight'

export interface ReplyHosts {
  ready(provider: ProviderId): boolean
  send(provider: ProviderId, command: HostCommand): void
}

export interface TurnsDeps {
  db: Database
  publish: (event: AppEvent) => void
  hosts: ReplyHosts
  vendorProgramFor: (provider: ProviderId) => SignInRequest
  /**
   * Where the Reply runs. It waits for `ready`, so it never writes into a
   * Snapshot being taken or a folder still being filled.
   */
  workingCopyFor: (
    claim: {
      treeId: string
      replyId: string
      parentReplyId: string | null
      replaced: string[]
    },
    /** The transaction that saves the Reply, so a folder not made saves nothing. */
    tx?: Writer
  ) => ClaimedWorkingCopy
  onRepliesDeleted: (treeId: string) => void
  compactionSettingsFor: (provider: ProviderId) => CompactionSettings
  permissionMode: () => PermissionMode
  platform: NodeJS.Platform
  sandboxFolders: Pick<
    ReplyRequest,
    'hiddenFolders' | 'treesFolder' | 'workingCopiesFolder'
  >
  listedModels: ListedModels
  attachmentDirs: AttachmentDirs
  now: () => Date
  onTurnsChanged: (treeId: string) => void
  onReplyFinished: (finished: FinishedReply) => void
}

export type NewPrompt = Omit<Extract<Command, {type: 'prompt.send'}>, 'type'>

export type CardAnswer = Omit<
  Extract<Command, {type: 'reply.answer-approval'}>,
  'type'
>

export type Turns = ReturnType<typeof createTurns>

/**
 * Create once per launch, before any host starts: it marks Replies the last
 * quit left `streaming` as `interrupted`.
 */
export function createTurns({
  db,
  publish,
  hosts,
  vendorProgramFor,
  workingCopyFor,
  onRepliesDeleted,
  compactionSettingsFor,
  permissionMode,
  platform,
  sandboxFolders,
  listedModels,
  attachmentDirs,
  now,
  onTurnsChanged,
  onReplyFinished,
}: TurnsDeps) {
  const inFlight = createInFlight(db, publish, onReplyFinished)
  const hiddenFolders = [...sandboxFolders.hiddenFolders, attachmentDirs.store]

  function systemPromptFor(text: string, working: WorkingFolder) {
    return withAppSections(text, working, platform)
  }

  db.update(schema.replies)
    .set({status: 'interrupted'})
    .where(eq(schema.replies.status, 'streaming'))
    .run()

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

  async function sendAfter(
    provider: ProviderId,
    request: Omit<ReplyRequest, 'systemPrompt'>,
    {
      systemPromptText,
      copy,
    }: {systemPromptText: string; copy: ClaimedWorkingCopy}
  ) {
    let working: WorkingFolder

    try {
      working = await copy.ready
    } catch (error: unknown) {
      inFlight.fail(request.replyId, {
        code: 'working-copy-failed',
        message: `This Branch’s files couldn’t be set up: ${error instanceof Error ? error.message : String(error)}`,
      })

      return
    }

    if (inFlight.writer(request.treeId, request.replyId)) {
      sendToHost(provider, {
        ...request,
        systemPrompt: systemPromptFor(systemPromptText, working),
      })
    }
  }

  /** The request waits for the Working copy, whose files section it sends. */
  function startOnHost(
    provider: ProviderId,
    request: Omit<ReplyRequest, 'systemPrompt'>,
    waiting: {systemPromptText: string; copy: ClaimedWorkingCopy}
  ): Reply {
    const {ready} = waiting.copy

    inFlight.track(provider, request)

    if (ready instanceof Promise) void sendAfter(provider, request, waiting)
    else {
      sendToHost(provider, {
        ...request,
        systemPrompt: systemPromptFor(waiting.systemPromptText, ready),
      })
    }

    return savedReply(db, request.replyId)
  }

  function promptRecorded(provider: ProviderId, recorded: PromptRecorded) {
    inFlight.recordPrompt(provider, recorded)
    clearCutOnPrompt(db, recorded)
  }

  function sessionOn(
    provider: ProviderId,
    {treeId, parentReplyId}: Pick<NewPrompt, 'treeId' | 'parentReplyId'>,
    failed: ReturnType<typeof failedToReplace>
  ) {
    if (failed?.provider === provider) return failed.session

    const continued =
      parentReplyId === null
        ? null
        : continuation(db, treeId, parentReplyId, failed?.promptId)

    return continued?.provider === provider ? continued.session : null
  }

  function refuseUnsendable(
    continued: Continuation | null,
    provider: ProviderId
  ) {
    if (!hosts.ready(provider)) {
      throw new Error(
        continued
          ? `Connect ${PROVIDER_NAMES[provider]} to continue this Thread.`
          : 'Connect a Provider to send a Prompt.'
      )
    }
  }

  return {
    list: (treeId: string) => listTurns(db, treeId),

    streaming: () => inFlight.streaming(),

    waitingApprovals: () => inFlight.waitingApprovals(),
    waitingApproval: ({treeId, replyId, approvalId}: CardAnswer) =>
      inFlight.waitingApproval(treeId, replyId, approvalId),

    lastModel: () => lastModel(db),

    /** Null when the Reply it answers is gone. */
    sendPrompt({
      treeId,
      parentReplyId,
      text,
      attachmentIds = [],
      model: picked,
    }: NewPrompt): CommandResult<'prompt.send'> | null {
      const continued =
        parentReplyId === null ? null : continuation(db, treeId, parentReplyId)

      if (parentReplyId !== null && !continued) return null

      const {provider, model} = picked

      refuseUnsendable(continued, provider)
      refuseTooManyImages(db, attachmentIds)

      const failed = failedToReplace(db, treeId, parentReplyId)
      const systemPrompt = treeSystemPrompt(db, treeId)

      const walked = threadTo(db, treeId, parentReplyId, picked, listedModels)

      // Before insertExchange: once the Prompt is saved, the session forks.
      const session = sessionOn(provider, {treeId, parentReplyId}, failed)

      const sending = {provider, treeId, attachmentDirs}

      const {
        prompt,
        reply,
        planned: {thread, attachments, attachmentFolders, copy},
      } = insertExchange(
        db,
        {
          treeId,
          parentReplyId,
          text,
          attachmentIds,
          provider,
          model,
          systemPromptId: systemPrompt.id,
          now: now(),
          replacing: failed,
        },
        (tx, {promptId, replyId}) => ({
          ...withAttachments(tx, walked, {...sending, promptId}),
          copy: workingCopyFor(
            {
              treeId,
              replyId,
              parentReplyId,
              replaced: failed?.replyIds ?? [],
            },
            tx
          ),
        })
      )

      const started = startOnHost(
        provider,
        {
          treeId,
          replyId: reply.id,
          model,
          prompt: {text, attachments, messageId: randomUUID()},
          vendorProgram: vendorProgramFor(provider),
          treeFolder: copy.folder,
          session,
          thread,
          compactionSettings: compactionSettingsFor(provider),
          systemPromptChanged: systemPromptChanged(db, provider, session, {
            systemPromptId: systemPrompt.id,
            workingCopyId: copy.id,
          }),
          tools: treeTools(db, treeId),
          permissionMode: permissionMode(),
          ...sandboxFolders,
          hiddenFolders,
          attachmentFolders,
          grants: treeGrants(db, treeId),
        },
        {systemPromptText: systemPrompt.text, copy}
      )

      onTurnsChanged(treeId)
      publish({type: 'LAST_MODEL_CHANGED', model: picked})

      return {
        prompt,
        reply: started,
        removed: {
          promptIds: failed?.promptIds ?? [],
          replyIds: failed?.replyIds ?? [],
        },
      }
    },

    retry(treeId: string, replyId: string): Reply | null {
      const recovered = recovery(db, treeId, replyId)

      if (!recovered) return null

      const {provider, model, systemPrompt, text, promptId, session} = recovered

      if (!hosts.ready(provider)) {
        throw new Error(`Connect ${PROVIDER_NAMES[provider]} to retry.`)
      }

      const {thread, attachments, attachmentFolders} = withAttachments(
        db,
        threadTo(
          db,
          treeId,
          recovered.parentReplyId,
          {provider, model},
          listedModels
        ),
        {provider, promptId, treeId, attachmentDirs}
      )

      const copy = workingCopyFor({
        treeId,
        replyId,
        parentReplyId: recovered.parentReplyId,
        replaced: [replyId],
      })

      resetReply(db, replyId)

      return startOnHost(
        provider,
        {
          treeId,
          replyId,
          model,
          prompt: {text, attachments, messageId: randomUUID()},
          vendorProgram: vendorProgramFor(provider),
          treeFolder: copy.folder,
          session,
          thread,
          compactionSettings: compactionSettingsFor(provider),
          systemPromptChanged: systemPromptChanged(db, provider, session, {
            systemPromptId: systemPrompt.id,
            workingCopyId: copy.id,
          }),
          tools: treeTools(db, treeId),
          permissionMode: permissionMode(),
          ...sandboxFolders,
          hiddenFolders,
          attachmentFolders,
          grants: treeGrants(db, treeId),
        },
        {systemPromptText: systemPrompt.text, copy}
      )
    },

    stop(treeId: string, replyId: string) {
      const provider = inFlight.writer(treeId, replyId)

      if (!provider) throw new Error('That Reply isn’t being written.')

      hosts.send(provider, {type: 'reply.stop', replyId})
    },

    /**
     * False once the card no longer waits. Throws when its host can't be
     * reached, after keeping an Always allow.
     */
    answerApproval({treeId, replyId, approvalId, answer}: CardAnswer): boolean {
      const waiting = inFlight.waitingApproval(treeId, replyId, approvalId)

      if (!waiting) return false

      if (answer === 'always-allow') {
        const granted = grantsFor(waiting.action)
        saveGrants(db, treeId, withGrants(treeGrants(db, treeId), granted))
      }

      hosts.send(waiting.provider, {
        type: 'approval.answer',
        approvalId,
        answer,
      })

      return true
    },

    stopAll(treeId: string) {
      for (const {provider, replyId} of inFlight.endIn(treeId)) {
        try {
          hosts.send(provider, {type: 'reply.stop', replyId})
        } catch {
          // A host that can't be reached writes nothing more.
        }
      }
    },

    hostEvent: (provider: ProviderId, event: ReplyEvent) =>
      inFlight.apply(provider, event),

    deletePrompt(
      treeId: string,
      promptId: string
    ): CommandResult<'prompt.delete'> | null {
      const deleted = deleteBelow(db, treeId, promptId)

      if (!deleted) return null

      const {promptIds, replyIds, cut} = deleted

      if (cut && hosts.ready(cut.provider)) {
        try {
          hosts.send(cut.provider, {
            type: 'session.cut',
            treeId,
            replyId: cut.replyId,
            session: cut.session,
            vendorProgram: vendorProgramFor(cut.provider),
          })
        } catch {
          // The next Prompt from that Reply cuts instead.
        }
      }

      onRepliesDeleted(treeId)
      onTurnsChanged(treeId)

      return {promptIds, replyIds}
    },

    hostPromptRecorded: promptRecorded,

    /**
     * Records the Prompt in the step that stores it, so a quit never leaves its
     * Reply naming the last attempt's Prompt.
     */
    hostSessionAppended(
      provider: ProviderId,
      sessionId: string,
      uuids: string[]
    ) {
      const prompt = inFlight.replyPromptedBy(uuids)

      if (!prompt) return

      const {treeId, replyId, messageId} = prompt
      promptRecorded(provider, {
        type: 'PROMPT_RECORDED',
        treeId,
        replyId,
        session: {sessionId, messageId},
      })
    },

    hostPromptDropped(provider: ProviderId, dropped: PromptDropped) {
      inFlight.dropPrompt(provider, dropped)
      clearCutOnDrop(db, dropped.treeId, dropped.replyId)
    },

    hostSessionCut: (provider: ProviderId, cut: SessionCutReport) =>
      clearCutOnReport(db, provider, cut),

    hostRecorded: (provider: ProviderId, recorded: ReplyRecorded) =>
      inFlight.record(provider, recorded),

    hostCrashed(provider: ProviderId) {
      inFlight.failAll(provider, {
        code: 'host-crashed',
        message: `${PROVIDER_NAMES[provider]} stopped unexpectedly.`,
      })
    },

    quitting: () => inFlight.saveAll(),
  }
}
