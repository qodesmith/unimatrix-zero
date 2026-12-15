import type {Continuation} from './continuation'
import type {CardAnswer, NewPrompt, TurnsDeps} from './types'
import type {CommandResult} from '@uz/contract/commands'
import type {
  PromptDropped,
  PromptRecorded,
  ReplyRecorded,
  SessionCutReport,
} from '@uz/contract/host'
import type {ModelChoice, ProviderId} from '@uz/contract/providers'
import type {Reply, ReplyEvent, RunFailure} from '@uz/contract/turns'

import {refuseTooManyImages} from '#modules/attachments/main'
import {schema} from '#modules/database/main'
import {indexReply} from '#modules/search/main'
import {saveGrants, treeGrants} from '#modules/trees/main'
import {grantsFor, withGrants} from '@uz/contract/permissions'
import {PROVIDER_NAMES} from '@uz/contract/providers'
import {eq} from 'drizzle-orm'
import {randomUUID} from 'node:crypto'

import {continuation, forkAt, recovery} from './continuation'
import {
  clearCutOnDrop,
  clearCutOnPrompt,
  clearCutOnReport,
  deleteBelow,
  failedToReplace,
} from './deletion'
import {createInFlight} from './in-flight'
import {plannedRetry, plannedSend} from './planned'
import {
  effectivePermissionMode,
  insertExchange,
  lastContextWindow,
  lastModel,
  listTurns,
  resetReply,
  systemPromptChanged,
  treeLinkedFolder,
  treeSystemPrompt,
  treeTools,
} from './rows'
import {createStarting} from './starting'
import {subagentIdsTo, threadTo, withAttachments} from './thread'

export {PARTIAL_SAVE_MS} from './in-flight'

export type {FinishedReply} from './in-flight'

export type {CardAnswer, NewPrompt, ReplyHosts, TurnsDeps} from './types'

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
  toolLibrariesFor,
}: TurnsDeps) {
  const inFlight = createInFlight(db, publish, onReplyFinished)
  const hiddenFolders = [...sandboxFolders.hiddenFolders, attachmentDirs.store]

  db.transaction(tx => {
    const interrupted = tx
      .update(schema.replies)
      .set({status: 'interrupted'})
      .where(eq(schema.replies.status, 'streaming'))
      .returning({id: schema.replies.id})
      .all()

    for (const {id} of interrupted) indexReply(tx, id)
  })

  const {startOnHost} = createStarting({
    db,
    hosts,
    inFlight,
    platform,
    toolLibrariesFor,
  })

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
    if (hosts.signedOut(provider)) {
      throw new Error(`Sign in to ${PROVIDER_NAMES[provider]} again to send.`)
    }

    if (hosts.wontStart(provider)) {
      throw new Error(`Download ${PROVIDER_NAMES[provider]} again to send.`)
    }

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

    contextWindow: (model: ModelChoice) => lastContextWindow(db, model),

    /**
     * Null when the Reply's session isn't on `to`'s Provider, or has nothing of
     * it.
     */
    summaryFork(treeId: string, replyId: string, to: ModelChoice) {
      const at = forkAt(db, treeId, replyId)

      if (at?.provider !== to.provider) return null

      return {
        ...at.fork,
        subagentIds: subagentIdsTo(db, treeId, replyId, to.provider),
      }
    },

    plannedSend(sent: Parameters<typeof plannedSend>[1]) {
      return plannedSend(db, sent)
    },

    plannedRetry(retried: Parameters<typeof plannedRetry>[1]) {
      return plannedRetry(db, retried)
    },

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
      const mode = effectivePermissionMode(db, treeId, permissionMode())

      const walked = threadTo(db, treeId, parentReplyId, picked, listedModels)

      // Before insertExchange: once the Prompt is saved, the session forks.
      const session = sessionOn(provider, {treeId, parentReplyId}, failed)

      const sending = {provider, treeId, attachmentDirs}

      const {
        prompt,
        reply,
        planned: {thread, subagentIds, attachments, attachmentFolders, copy},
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
          permissionMode: mode,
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
              replacedSnapshots: failed?.snapshots,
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
          workingCopy: copy.folder,
          session,
          thread,
          subagentIds,
          compactionSettings: compactionSettingsFor(provider),
          systemPromptChanged: systemPromptChanged(db, provider, session, {
            systemPromptId: systemPrompt.id,
            workingCopyId: copy.id,
            permissionMode: mode,
          }),
          tools: treeTools(db, treeId),
          permissionMode: mode,
          ...sandboxFolders,
          ...treeLinkedFolder(db, treeId),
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

      if (hosts.signedOut(provider)) {
        throw new Error(
          `Sign in to ${PROVIDER_NAMES[provider]} again to retry.`
        )
      }

      if (hosts.wontStart(provider)) {
        throw new Error(`Download ${PROVIDER_NAMES[provider]} again to retry.`)
      }

      if (!hosts.ready(provider)) {
        throw new Error(`Connect ${PROVIDER_NAMES[provider]} to retry.`)
      }

      const {thread, subagentIds, attachments, attachmentFolders} =
        withAttachments(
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

      const mode = effectivePermissionMode(db, treeId, permissionMode())
      resetReply(db, replyId, mode)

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
            permissionMode: mode,
          }),
          tools: treeTools(db, treeId),
          permissionMode: mode,
          ...sandboxFolders,
          ...treeLinkedFolder(db, treeId),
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

    runningOn: (provider: ProviderId) => inFlight.countOn(provider),

    /** Ends them at once, as their host may be about to go. */
    stopAllOn(provider: ProviderId, why: RunFailure) {
      for (const replyId of inFlight.stopAllOn(provider, why)) {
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
            subagentIds: subagentIdsTo(db, treeId, cut.replyId, cut.provider),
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
