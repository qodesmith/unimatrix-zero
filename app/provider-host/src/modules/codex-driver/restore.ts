import type {SessionStoreClient} from '#modules/session-store/main'
import type {Restored} from './rebuild'
import type {Running} from './running'
import type {LoadedThread, ThreadConfig} from './threads'
import type {ParamsOf} from './wire'
import type {ReplyRequest, ReplySession} from '@uz/contract/host'
import type {SandboxAvailability} from '@uz/contract/providers'

import {isDeepStrictEqual} from 'node:util'

import {settingsOf} from './rebuild'
import {requestRevert} from './revert'
import {folderOf, rolloutAt, writeSessionBack} from './rollouts'
import {loadThread} from './threads'

interface RestoreDeps {
  store: SessionStoreClient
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

export function createRestore(deps: RestoreDeps) {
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
      const old = rolloutAt(configDir, thread.path)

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
    {
      session,
      dropFrom,
      sandbox,
    }: {
      session: ReplySession
      dropFrom: string | null
      sandbox: SandboxAvailability
    },
    config: ThreadConfig
  ): Promise<Restored> {
    const {configDir} = request.vendorProgram
    const settings = settingsOf(request, sandbox)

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
      await writeSessionBack(
        running.server,
        deps.store,
        {codexHome: configDir, threadId: id, subagentIds: request.subagentIds},
        {rewind}
      )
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

  return {revert, restore}
}
