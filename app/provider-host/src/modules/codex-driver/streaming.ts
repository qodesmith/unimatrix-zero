import type {Approvals} from '#modules/approvals/main'
import type {WhenIdle} from '#modules/idle/main'
import type {
  ContentEvent,
  Ending,
  ReplyRun,
  WriteReplyEvent,
} from '#modules/reply-runs/main'
import type {SessionStoreClient} from '#modules/session-store/main'
import type {OpenAppServer} from './app-server'
import type {Received} from './asking'
import type {UserInput} from './protocol/v2/UserInput'
import type {RateLimits} from './rate-limit-wire'
import type {RunFinished} from './replies'
import type {Running} from './running'
import type {LoadedThread} from './threads'
import type {Notification} from './wire'
import type {
  PromptRecorded,
  ProviderDriver,
  ReplyRequest,
  SignInRequest,
} from '@uz/contract/host'
import type {SandboxAvailability, UsageReport} from '@uz/contract/providers'

import {createInbox} from '#modules/inbox/main'
import {ProgramCrashed, createReplyRuns} from '#modules/reply-runs/main'
import {userHome} from '#modules/sandbox/main'

import {createTurnAsking} from './asking'
import {deleteThreads} from './deletion'
import {codexContent} from './input'
import {readModels} from './models'
import {limitLifts} from './rate-limits'
import {openThread, resumeForCut, turnAccessOf} from './rebuild'
import {createOutsideSandboxTelling, createReplyMapper} from './replies'
import {createRestore} from './restore'
import {createTurnReviews} from './reviews'
import {folderOf, readRollouts, removeRollouts, saveSession} from './rollouts'
import {createAppServers} from './running'
import {signedOutIf} from './signed-out'
import {skillRulesOf} from './skills'
import {createSubagents} from './subagents'
import {configOf} from './threads'
import {usageOf} from './usage'

/** A push for any other bucket carries another limit's windows, not the plan's. */
const PLAN_LIMIT_ID = 'codex'

export const IDLE_CLOSE_MS = 10 * 60 * 1000

export interface CodexRepliesDeps {
  store: SessionStoreClient
  open: OpenAppServer
  whenIdle: WhenIdle
  approvals: Approvals
  probeSandbox: ProviderDriver['probeSandbox']
  platform: NodeJS.Platform
}

type CutRequest = Parameters<ProviderDriver['cutSession']>[0]

type DeleteRequest = Parameters<ProviderDriver['deleteSessions']>[0]

type ForgetRequest = Parameters<ProviderDriver['forgetSessions']>[0]

/** A Stop after the Reply's own turn completed still cut its Subagents short. */
function stoppedIf(cutShort: boolean, finished: RunFinished): RunFinished {
  return cutShort && finished.status === 'complete'
    ? {...finished, status: 'stopped'}
    : finished
}

/** A thread keeps the instructions it started with through any resume. */
function resumable(request: ReplyRequest) {
  return request.systemPromptChanged ? null : request.session
}

export function createCodexReplies(deps: CodexRepliesDeps) {
  let limits: RateLimits = {limitId: null, primary: null, secondary: null}
  const cuts = new Map<string, Promise<unknown>>()
  const replyingOn = new Map<string, number>()

  function holdThread(threadId: string | undefined) {
    if (threadId === undefined) return () => undefined

    replyingOn.set(threadId, (replyingOn.get(threadId) ?? 0) + 1)

    return () => {
      const left = (replyingOn.get(threadId) ?? 1) - 1

      if (left > 0) replyingOn.set(threadId, left)
      else replyingOn.delete(threadId)
    }
  }

  const usageListeners: ((report: UsageReport) => void)[] = []

  function onUsage(listener: (report: UsageReport) => void) {
    usageListeners.push(listener)
  }

  function tellUsage(report: UsageReport) {
    for (const listener of usageListeners) listener(report)
  }

  function onRateLimits(notification: Notification) {
    if (notification.method !== 'account/rateLimits/updated') return

    const pushed = notification.params.rateLimits
    const {limitId, primary, secondary, rateLimitReachedType} = pushed
    const report = usageOf(pushed, true)
    const planBucket = limitId === null || limitId === PLAN_LIMIT_ID

    if (planBucket && report.windows.length > 0) tellUsage(report)

    limits = {
      limitId,
      primary: primary ?? limits.primary,
      secondary: secondary ?? limits.secondary,
      rateLimitReachedType,
    }
  }

  const {claim, release, forget, mcpSignedIn, unload, closeAll} =
    createAppServers({
      open: deps.open,
      whenIdle: deps.whenIdle,
      listen: onRateLimits,
    })

  const {revert, restore} = createRestore(deps)

  async function cutThread(
    request: CutRequest,
    before: Promise<unknown> | undefined
  ) {
    await before

    const {session, vendorProgram} = request
    const {configDir} = vendorProgram
    const running = await claim(vendorProgram)

    try {
      const thread =
        running.threads.get(session.sessionId) ??
        (await resumeForCut(running, deps.store, request))

      await revert(running, thread, session.dropFrom, configDir)

      const files = await readRollouts(running.server, configDir, thread.id)

      await deps.store.saveFiles(folderOf(thread.id), files)

      return true
    } finally {
      release(running)
    }
  }

  async function forgetCut(threadId: string, settled: Promise<unknown>) {
    await settled

    if (cuts.get(threadId) === settled) cuts.delete(threadId)
  }

  async function cutSession(request: CutRequest) {
    const id = request.session.sessionId
    const cutting = cutThread(request, cuts.get(id))
    const settled = cutting.catch(() => undefined)

    cuts.set(id, settled)
    void forgetCut(id, settled)

    return cutting
  }

  async function deleteSessions({sessionIds, vendorProgram}: DeleteRequest) {
    const unused = sessionIds.filter(id => !replyingOn.has(id))

    if (unused.length === 0) return

    const running = await claim(vendorProgram)

    try {
      await deleteThreads(running.server, unused)
    } finally {
      release(running)
    }
  }

  // The next Reply writes the app's copy back, but leaves alone a longer
  // rollout on disk, as the one before a Restore often is.
  async function forgetSessions({sessionIds, vendorProgram}: ForgetRequest) {
    const unused = sessionIds.filter(id => !replyingOn.has(id))

    await unload(unused)

    for (const id of unused) removeRollouts(vendorProgram.configDir, id)
  }

  async function listModels(vendorProgram: SignInRequest) {
    const running = await claim(vendorProgram)

    try {
      return await readModels(running.server)
    } finally {
      release(running)
    }
  }

  async function readUsage(vendorProgram: SignInRequest) {
    const running = await claim(vendorProgram)

    try {
      const {rateLimits} = await running.server.request(
        'account/rateLimits/read',
        {excludeResetCreditDetails: true}
      )

      tellUsage(usageOf(rateLimits, false))
    } finally {
      release(running)
    }
  }

  async function* send(
    running: Running,
    request: ReplyRequest,
    {
      thread,
      input,
      sandbox,
    }: {thread: LoadedThread; input: UserInput[]; sandbox: SandboxAvailability},
    run: ReplyRun
  ): AsyncGenerator<ContentEvent | PromptRecorded, Ending> {
    const ids = {treeId: request.treeId, replyId: request.replyId}
    const {server} = running
    const inbox = createInbox<Received>()
    void server.exited.then(() => inbox.push({method: 'exited'}))

    const outside = createOutsideSandboxTelling(ids, sandbox)

    const subagents = createSubagents({
      server,
      ids,
      workingCopy: request.workingCopy,
      threadId: thread.id,
      outside,
    })

    const unlisten = server.listen(notification => {
      subagents.heard(notification)
      inbox.push(notification)
    })

    const asking = createTurnAsking({
      server,
      approvals: deps.approvals,
      request,
      threadId: thread.id,
      isSubagentThread: from => subagents.isSubagentThread(from),
      push: received => inbox.push(received),
      sandbox,
    })

    let unstoppable: (() => void) | null = null
    const unhold = holdThread(thread.id)

    try {
      const started = await server.request('turn/start', {
        threadId: thread.id,
        input,
        model: request.model,
        // Every turn too: a deletion cut resumes its thread read-only in the
        // config folder, and a loaded thread may have run under another mode.
        ...turnAccessOf(request, sandbox),
      })

      thread.model = request.model

      const turnId = started.turn.id
      thread.turns.push(turnId)
      subagents.begin(turnId)

      yield {
        ...ids,
        type: 'PROMPT_RECORDED',
        session: {sessionId: thread.id, messageId: turnId},
      }

      unstoppable = run.stoppable(async () => subagents.stop())

      const mapper = createReplyMapper(ids, request.workingCopy)
      const reviews = createTurnReviews({ids, workingCopy: request.workingCopy})
      let finished: RunFinished | null = null

      for (;;) {
        const notification = await inbox.next()

        if (notification.method === 'exited') {
          throw new ProgramCrashed('Codex stopped before finishing this Reply.')
        }

        if (notification.method === 'shown') {
          yield notification.event
          continue
        }

        if (asking.took(notification)) continue

        // Other threads' notifications arrive here too, and a resume repeats the last turn's token count.
        const owner = subagents.track(notification)

        if (owner === null) continue

        asking.seen(notification)

        if (owner === 'reply') {
          yield* subagents.startedBy(notification)
          yield* reviews.seen(notification)

          if (notification.method === 'turn/completed') {
            yield* reviews.ended(
              notification.params.turn.status === 'interrupted'
            )
            yield* mapper.neverAllowed(asking.unansweredEdits())
            yield* outside.turnEnded(mapper, notification.params.turn, [
              ...asking.letOut(),
              ...reviews.letOut(),
            ])
          }

          yield* mapper.map(notification)

          if (notification.method === 'turn/completed') {
            finished = mapper.finished(
              notification.params.turn,
              limitLifts(limits)
            )
          }
        } else {
          yield* subagents.map(owner, notification, asking)
        }

        if (finished?.status === 'failed') {
          subagents.abandon()

          return {finished: await signedOutIf(server, finished)}
        }

        if (finished === null || subagents.running) continue

        await saveSession(server, deps.store, {
          codexHome: request.vendorProgram.configDir,
          threadId: thread.id,
          subagentIds: subagents.ids,
        })

        return {
          finished: stoppedIf(subagents.cutShort, finished),
          recorded: {
            ...ids,
            type: 'REPLY_RECORDED',
            model: thread.model,
            session: {sessionId: thread.id, messageId: turnId},
          },
        }
      }
    } finally {
      unhold()
      unstoppable?.()
      asking.close()
      unlisten()
    }
  }

  // An app-server that exited while idle answers nothing, so try once more on
  // a new one. Codex keeps a cut on disk, so the retry doesn't cut again.
  async function* writeHeld(
    request: ReplyRequest,
    run: ReplyRun
  ): AsyncGenerator<WriteReplyEvent, Ending> {
    const {treeId, replyId} = request
    const session = resumable(request)
    let dropFrom = session?.type === 'cut' ? session.dropFrom : null

    if (session) await cuts.get(session.sessionId)

    const content = await codexContent(request)

    const sandbox = await deps.probeSandbox(
      request.vendorProgram,
      request.permissionMode
    )

    for (let attempt = 1; ; attempt++) {
      const running = await claim(request.vendorProgram)
      let heard = false

      try {
        const {server, threads} = running

        const config = configOf(
          request,
          sandbox,
          userHome(deps.platform),
          await skillRulesOf(server, request)
        )

        const opened = await openThread(
          {server, threads, sandbox, config},
          request,
          session &&
            (async () =>
              restore(running, request, {session, dropFrom, sandbox}, config))
        )

        if (opened.rebuilt) yield {type: 'SESSION_REBUILT', treeId, replyId}

        if (opened.dropped) {
          dropFrom = null
          yield {type: 'PROMPT_DROPPED', treeId, replyId}
        }

        const input = await content.input(opened.replay)

        const sent = send(
          running,
          request,
          {thread: opened.thread, input, sandbox},
          run
        )

        for (;;) {
          const step = await sent.next()

          if (step.done) return step.value

          heard = true
          yield step.value
        }
      } catch (error) {
        if (heard || attempt === 2 || !running.server.hasExited) throw error

        forget(running)
      } finally {
        release(running)
      }
    }
  }

  async function* write(
    request: ReplyRequest,
    run: ReplyRun
  ): AsyncGenerator<WriteReplyEvent, Ending> {
    const unhold = holdThread(request.session?.sessionId)

    try {
      return yield* writeHeld(request, run)
    } finally {
      unhold()
    }
  }

  return {
    ...createReplyRuns(write),
    cutSession,
    deleteSessions,
    forgetSessions,
    listModels,
    readUsage,
    onUsage,
    mcpSignedIn,
    closeAll,
  }
}
