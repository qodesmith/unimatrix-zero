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
import type {Restored} from './rebuild'
import type {Running} from './running'
import type {LoadedThread, ThreadConfig} from './threads'
import type {Notification, ParamsOf, RateLimits} from './wire'
import type {
  PromptRecorded,
  ProviderDriver,
  ReplyRequest,
  ReplySession,
  SignInRequest,
} from '@uz/contract/host'
import type {ReplyEvent} from '@uz/contract/turns'

import {createInbox} from '#modules/inbox/main'
import {ProgramCrashed, createReplyRuns} from '#modules/reply-runs/main'
import {isDeepStrictEqual} from 'node:util'

import {createTurnAsking} from './asking'
import {codexContent} from './input'
import {readModels} from './models'
import {limitLifts} from './rate-limits'
import {openThread, resumeForCut, settingsOf, turnAccessOf} from './rebuild'
import {createReplyMapper} from './replies'
import {requestRevert} from './revert'
import {createTurnReviews} from './reviews'
import {folderOf, readRollouts, rolloutAt, writeRolloutsBack} from './rollouts'
import {createAppServers} from './running'
import {skillRulesOf} from './skills'
import {createSubagents} from './subagents'
import {configOf, loadThread} from './threads'

export const IDLE_CLOSE_MS = 10 * 60 * 1000

export interface CodexRepliesDeps {
  store: SessionStoreClient
  open: OpenAppServer
  whenIdle: WhenIdle
  approvals: Approvals
  platform: NodeJS.Platform
}

type CutRequest = Parameters<ProviderDriver['cutSession']>[0]

type RunFinished = Extract<ReplyEvent, {type: 'RUN_FINISHED'}>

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

/** Codex ignores `config` on resuming a thread a client is subscribed to. */
async function reload(
  running: Running,
  thread: LoadedThread,
  settings: ParamsOf<'thread/start'>,
  config: ThreadConfig
) {
  await running.server.request('thread/unsubscribe', {threadId: thread.id})

  const opened = await running.server.request('thread/resume', {
    threadId: thread.id,
    ...settings,
    config,
    excludeTurns: true,
  })

  return loadThread(running.threads, opened, thread.turns, config)
}

export function createCodexReplies(deps: CodexRepliesDeps) {
  let limits: RateLimits = {primary: null, secondary: null}
  const cuts = new Map<string, Promise<unknown>>()

  function onRateLimits(notification: Notification) {
    if (notification.method !== 'account/rateLimits/updated') return

    const {primary, secondary, rateLimitReachedType} =
      notification.params.rateLimits

    limits = {
      primary: primary ?? limits.primary,
      secondary: secondary ?? limits.secondary,
      rateLimitReachedType,
    }
  }

  const {claim, release, forget, mcpSignedIn} = createAppServers({
    open: deps.open,
    whenIdle: deps.whenIdle,
    listen: onRateLimits,
  })

  // The new rollout points into the old one, maybe past the app's copy, so
  // save the old one again.
  async function revert(
    running: Running,
    thread: LoadedThread,
    beforeTurnId: string,
    configDir: string
  ) {
    const answer = await requestRevert(running.server, thread.id, beforeTurnId)

    if (answer) {
      const old =
        thread.path === null ? null : rolloutAt(configDir, thread.path)

      if (old) await deps.store.saveFiles(folderOf(thread.id), [old])

      thread.path = answer.thread.path
    }

    const at = thread.turns.indexOf(beforeTurnId)

    if (at !== -1) thread.turns.length = at
  }

  async function dropAfter(
    running: Running,
    thread: LoadedThread,
    messageId: string | null,
    configDir: string
  ) {
    const at = messageId === null ? -1 : thread.turns.indexOf(messageId)
    const next = at === -1 ? undefined : thread.turns[at + 1]

    if (next !== undefined) await revert(running, thread, next, configDir)
  }

  async function restore(
    running: Running,
    request: ReplyRequest,
    {session, dropFrom}: {session: ReplySession; dropFrom: string | null},
    config: ThreadConfig
  ): Promise<Restored> {
    const {configDir} = request.vendorProgram
    const settings = settingsOf(request, deps.platform)

    const {sessionId: id, messageId, type} = session
    const fork = type === 'fork'
    const rewind = type === 'rewind'
    const loaded = running.threads.get(id)
    const openedAt = messageId === null ? [] : [messageId]

    async function cut(thread: LoadedThread) {
      if (dropFrom === null) return {thread, dropped: false}

      await revert(running, thread, dropFrom, configDir)

      return {thread, dropped: true}
    }

    if (loaded && !fork) {
      const thread = isDeepStrictEqual(loaded.config, config)
        ? loaded
        : await reload(running, loaded, settings, config)

      if (!rewind) return cut(thread)

      await dropAfter(running, thread, messageId, configDir)

      return {thread, dropped: false}
    }

    // Codex forks and resumes from the rollout on disk, which only a loaded
    // thread is sure to have written here.
    if (!loaded) {
      writeRolloutsBack(configDir, await deps.store.loadFiles(folderOf(id)), {
        rewind,
      })
    }

    if (fork) {
      const thread = loadThread(
        running.threads,
        await running.server.request('thread/fork', {
          threadId: id,
          lastTurnId: messageId,
          ...settings,
          config,
          excludeTurns: true,
        }),
        openedAt,
        config
      )

      return {thread, dropped: false}
    }

    const resumed = loadThread(
      running.threads,
      await running.server.request('thread/resume', {
        threadId: id,
        ...settings,
        config,
        excludeTurns: true,
      }),
      openedAt,
      config
    )

    return cut(resumed)
  }

  async function cutThread(
    {session, vendorProgram}: CutRequest,
    before: Promise<unknown> | undefined
  ) {
    await before

    const {configDir} = vendorProgram
    const running = await claim(vendorProgram)

    try {
      const thread =
        running.threads.get(session.sessionId) ??
        (await resumeForCut(
          running,
          session,
          configDir,
          await deps.store.loadFiles(folderOf(session.sessionId))
        ))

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

  async function listModels(vendorProgram: SignInRequest) {
    const running = await claim(vendorProgram)

    try {
      return await readModels(running.server)
    } finally {
      release(running)
    }
  }

  async function* send(
    running: Running,
    request: ReplyRequest,
    {thread, input}: {thread: LoadedThread; input: UserInput[]},
    run: ReplyRun
  ): AsyncGenerator<ContentEvent | PromptRecorded, Ending> {
    const ids = {treeId: request.treeId, replyId: request.replyId}
    const {server} = running
    const inbox = createInbox<Received>()
    void server.exited.then(() => inbox.push({method: 'exited'}))

    const subagents = createSubagents({
      server,
      ids,
      workingCopy: request.workingCopy,
      threadId: thread.id,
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
      platform: deps.platform,
    })

    let unstoppable: (() => void) | null = null

    try {
      const started = await server.request('turn/start', {
        threadId: thread.id,
        input,
        model: request.model,
        // Every turn too: a deletion cut resumes its thread read-only in the
        // config folder, and a loaded thread may have run under another mode.
        ...turnAccessOf(request, deps.platform),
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
          }

          yield* mapper.map(notification)

          if (notification.method === 'turn/completed') {
            finished = mapper.finished(
              notification.params.turn,
              limitLifts(limits)
            )
          }
        } else {
          yield* subagents.map(owner, notification, asking.unansweredEdits())
        }

        if (finished?.status === 'failed') {
          subagents.abandon()

          return {finished}
        }

        // The Reply ends once its turn and every Subagent's have.
        if (finished === null || subagents.running) continue

        const {configDir} = request.vendorProgram
        const files = await readRollouts(server, configDir, thread.id)
        await deps.store.saveFiles(folderOf(thread.id), files)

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
      unstoppable?.()
      asking.close()
      unlisten()
    }
  }

  // An app-server that exited while idle answers nothing, so try once more on
  // a new one. Codex keeps a cut on disk, so the retry doesn't cut again.
  async function* write(
    request: ReplyRequest,
    run: ReplyRun
  ): AsyncGenerator<WriteReplyEvent, Ending> {
    const {treeId, replyId} = request
    const session = resumable(request)
    let dropFrom = session?.type === 'cut' ? session.dropFrom : null

    if (session) await cuts.get(session.sessionId)

    const content = await codexContent(request)

    for (let attempt = 1; ; attempt++) {
      const running = await claim(request.vendorProgram)
      let heard = false

      try {
        const {server, threads} = running

        const config = configOf(
          request,
          deps.platform,
          await skillRulesOf(server, request)
        )

        const opened = await openThread(
          {server, threads, platform: deps.platform, config},
          request,
          session &&
            (async () => restore(running, request, {session, dropFrom}, config))
        )

        if (opened.rebuilt) yield {type: 'SESSION_REBUILT', treeId, replyId}

        if (opened.dropped) {
          dropFrom = null
          yield {type: 'PROMPT_DROPPED', treeId, replyId}
        }

        const input = await content.input(opened.replay)
        const sent = send(running, request, {thread: opened.thread, input}, run)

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

  return {
    ...createReplyRuns(write),
    cutSession,
    listModels,
    mcpSignedIn,
  }
}
