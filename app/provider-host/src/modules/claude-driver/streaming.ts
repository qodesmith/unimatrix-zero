import type {Approvals} from '#modules/approvals/main'
import type {WhenIdle} from '#modules/idle/main'
import type {ContentPart} from '#modules/prompt-content/main'
import type {ContentEvent, Ending, ReplyRun} from '#modules/reply-runs/main'
import type {SessionStoreClient} from '#modules/session-store/main'
import type {Silent, WhenSilent} from './heard'
import type {Live} from './live'
import type {McpStatusFeed} from './mcp-status'
import type {Outcome} from './outcome'
import type {Restore} from './resumption'
import type {QueryFn} from './session'
import type {ClaudeSignInDeps} from './sign-in'
import type {UsageFeed} from './usage-feed'
import type {
  ModelInfo,
  SpawnOptions,
  SpawnedProcess,
} from '@anthropic-ai/claude-agent-sdk'
import type {
  ProviderDriver,
  ReplyRequest,
  SignInRequest,
} from '@uz/contract/host'
import type {RunFailure} from '@uz/contract/turns'

import {failureOf} from '#modules/failures/main'
import {createReplyRuns} from '#modules/reply-runs/main'

import {createApprovalFeed} from './approval-feed'
import {claudeEnvironment} from './environment'
import {firstHeard, silentEnding, startingWith} from './heard'
import {startLive, storeFor} from './live'
import {sessionLost} from './outcome'
import {createRefreshSession} from './refresh'
import {createReplyMapper} from './replies'
import {contentOf, cutAt, resumption, servedThrough} from './resumption'
import {createClaudeReviews} from './reviews'
import {openSession} from './session'
import {
  projectKeyOf,
  saveNewToolResults,
  writeTranscriptBack,
} from './transcripts'
import {createWarmSessions} from './warm'

export interface ClaudeRepliesDeps {
  store: SessionStoreClient
  query: QueryFn
  spawn: (options: SpawnOptions) => SpawnedProcess
  hostEnv: ClaudeSignInDeps['hostEnv']
  probeSandbox: ProviderDriver['probeSandbox']
  whenIdle: WhenIdle
  maxWarm: number
  whenSilent: WhenSilent
  platform: NodeJS.Platform
  learnModels: (models: ModelInfo[]) => void
  resolveModel: (id: string) => string
  approvals: Approvals
  mcpStatus: McpStatusFeed
  usage: UsageFeed
  refreshIdle: WhenIdle
}

type Mapper = ReturnType<typeof createReplyMapper>

interface Sending {
  request: ReplyRequest
  content: ContentPart[]
}

type Answered =
  | {session: Live; outcome: Outcome}
  | {session: null; outcome: Silent}

function crashed(message: string): RunFailure {
  return {code: 'program-crashed', message}
}

export function createClaudeReplies(deps: ClaudeRepliesDeps) {
  const warm = createWarmSessions<Live>({
    whenIdle: deps.whenIdle,
    max: deps.maxWarm,
    resolveModel: deps.resolveModel,
  })

  const refresh = createRefreshSession({
    whenIdle: deps.refreshIdle,
    open: async vendorProgram => {
      const {program, configDir} = vendorProgram

      if (!program) throw new Error('The manifest names no Claude program.')

      return openSession(deps.query, {
        pathToClaudeCodeExecutable: program.path,
        env: claudeEnvironment(await deps.hostEnv(vendorProgram), configDir),
        cwd: configDir,
        settingSources: [],
        settings: {autoMemoryEnabled: false},
        spawnClaudeCodeProcess: deps.spawn,
      })
    },
  })

  /** On an open `claude`; a new one only when the user asked (PRD §16). */
  async function readUsage(vendorProgram: SignInRequest, asked: boolean) {
    const warmSession = warm.any()

    if (warmSession) {
      await deps.usage.readOn(warmSession)

      return
    }

    await refresh.read(vendorProgram, asked, deps.usage.readOn)
  }

  async function filesOf(request: ReplyRequest, restore: Restore) {
    if (request.session) await warm.closed(request.session.sessionId)

    const {resume} = resumption(request.session, restore)

    return resume
      ? storeFor(deps.store, request).loadFiles({
          projectKey: projectKeyOf(request.workingCopy),
          sessionId: resume,
        })
      : []
  }

  async function open(
    request: ReplyRequest,
    restore: Restore,
    run: ReplyRun
  ): Promise<Live | Silent> {
    const {program} = request.vendorProgram

    if (!program) throw new Error('The manifest names no Claude program.')

    const stop = {asked: false, ...Promise.withResolvers<Silent>()}

    const unstoppable = run.stoppable(async () => {
      stop.asked = true
      stop.resolve({silent: 'stopped'})
    })

    try {
      const ready = await Promise.race([
        Promise.all([
          filesOf(request, restore),
          deps.hostEnv(request.vendorProgram),
          deps.probeSandbox(request.vendorProgram, request.permissionMode),
        ]),
        stop.promise,
      ])

      // A Stop can lose the race to a `filesOf` with nothing to wait for.
      if ('silent' in ready || stop.asked) return {silent: 'stopped'}

      const [files, env, probed] = ready

      return startLive(deps, request, restore, {files, env, probed}, program)
    } finally {
      unstoppable()
    }
  }

  async function* reply(
    session: Live,
    mapper: Mapper,
    {request, content}: Sending,
    run: ReplyRun
  ): AsyncGenerator<ContentEvent, Outcome> {
    const messages = session.send(content, request.prompt.messageId)
    let heard = false
    let unstoppable: (() => void) | null = null
    const feed = createApprovalFeed()
    const reviews = createClaudeReviews(request)

    session.asking.current = deps.approvals.forReply(request, feed.emit)

    try {
      const first = await firstHeard(messages, run, deps.whenSilent)

      if ('silent' in first) {
        // Else a `claude` only slow to start goes on to write the Reply.
        void session.interrupt().catch(() => undefined)

        return first
      }

      if (!first.done) {
        heard = true
        unstoppable = run.stoppable(async () => session.interrupt())

        for await (const fed of feed.merge(
          startingWith(first.value, messages)
        )) {
          if (fed.kind === 'approval') {
            yield fed.event
            continue
          }

          if (fed.message.type === 'result') return {result: fed.message}

          deps.mcpStatus.seen(fed.message, request.mcpServers)
          deps.usage.seen(fed.message)
          yield* mapper.map(fed.message)
          yield* reviews.seen(fed.message)
        }
      }

      return {
        failure: crashed('Claude stopped before finishing this Reply.'),
        heard,
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)

      // Once heard, the only thing that throws is `claude` going away.
      return {failure: heard ? crashed(message) : failureOf(message), heard}
    } finally {
      unstoppable?.()
      session.asking.current = null
    }
  }

  function claimable(request: ReplyRequest): Live | null {
    const {session} = request

    if (!session || session.type === 'fork') return null

    const claimed = warm.claim(session, request)

    if (claimed && cutAt(session) !== null) {
      warm.drop(claimed)

      return null
    }

    return claimed
  }

  async function* replyOnce(
    request: ReplyRequest,
    mapper: Mapper,
    run: ReplyRun
  ): AsyncGenerator<ContentEvent, Answered> {
    const sending: Sending = {request, content: await contentOf(request)}
    const claimed = claimable(request)

    if (claimed) {
      const outcome = yield* reply(claimed, mapper, sending, run)

      if (!('failure' in outcome) || outcome.heard || !claimed.ended) {
        return {session: claimed, outcome}
      }

      warm.drop(claimed)
    }

    const session = await open(request, request.session ? 'store' : 'none', run)

    if ('silent' in session) return {session: null, outcome: session}

    warm.add(session)
    const outcome = yield* reply(session, mapper, sending, run)

    const refused =
      !('silent' in outcome) && !session.started && session.restore === 'store'

    if (!refused || !request.session) return {session, outcome}

    warm.drop(session)

    const writtenBack = await writeTranscriptBack(
      session.store,
      {
        configDir: request.vendorProgram.configDir,
        projectKey: session.projectKey,
        sessionId: request.session.sessionId,
      },
      servedThrough(request.session)
    )

    if (!writtenBack) return {session, outcome}

    const fallback = await open(request, 'file', run)

    if ('silent' in fallback) return {session: null, outcome: fallback}

    warm.add(fallback)

    return {
      session: fallback,
      outcome: yield* reply(fallback, mapper, sending, run),
    }
  }

  /** Exact restore first, then a new session told the Thread (ADR 0001). */
  async function* answer(
    request: ReplyRequest,
    mapper: Mapper,
    run: ReplyRun
  ): AsyncGenerator<ContentEvent, Answered> {
    const {treeId, replyId, thread} = request
    const rebuilt = {treeId, replyId, type: 'SESSION_REBUILT'} as const

    if (!request.session) {
      if (thread.length > 0) yield rebuilt

      return yield* replyOnce(request, mapper, run)
    }

    const restored = yield* replyOnce(request, mapper, run)

    if (
      thread.length === 0 ||
      restored.session === null ||
      !sessionLost(restored.outcome)
    ) {
      return restored
    }

    warm.drop(restored.session)
    yield rebuilt

    return yield* replyOnce({...request, session: null}, mapper, run)
  }

  async function* write(
    request: ReplyRequest,
    run: ReplyRun
  ): AsyncGenerator<ContentEvent, Ending> {
    const {treeId, replyId} = request
    const ids = {treeId, replyId}
    const mapper = createReplyMapper(ids, request.workingCopy)
    const answered = yield* answer(request, mapper, run)

    if (answered.session === null) return silentEnding(ids, answered.outcome)

    const {session, outcome} = answered

    run.afterward(status => {
      if ('silent' in outcome) {
        warm.abort(session)
      } else if (status === 'failed' || session.ended) {
        warm.drop(session)
      } else {
        warm.release(session)
      }
    })

    if ('silent' in outcome) {
      return silentEnding(ids, outcome)
    }

    if ('failure' in outcome) {
      return {
        finished: {
          ...ids,
          type: 'RUN_FINISHED',
          status: 'failed',
          failure: outcome.failure,
        },
      }
    }

    const finished = mapper.finished(outcome.result)

    if (finished.status === 'failed') return {finished}

    const recorded = mapper.recorded()
    const {sessionId} = session

    if (sessionId) await saveNewToolResults(session, sessionId)

    session.messageId = recorded?.uuid ?? null

    return {
      finished,
      recorded:
        recorded && sessionId
          ? {
              ...ids,
              type: 'REPLY_RECORDED',
              model: recorded.model,
              session: {sessionId, messageId: recorded.uuid},
            }
          : null,
    }
  }

  return {
    ...createReplyRuns(write),
    /** `claude` cuts with `resumeSessionAt` when the next Prompt resumes. */
    cutSession: async () => false,
    readUsage,
    mcpSignedIn: warm.closeHolding,
    signingIn: async () => {
      await Promise.all([warm.closeAll(), refresh.closeAll()])
    },
    forgetSessions: warm.closeIdle,
  }
}
