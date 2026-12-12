import type {AppServer} from './app-server'
import type {Method, Notification, ParamsOf, ResponseOf} from './wire'
import type {OneShotRequest} from '@uz/contract/host'

import {fakeStore} from '#modules/test-store/main'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, expect, it} from 'vitest'

import {runCodexOneShot} from './one-shot'
import {folderOf} from './rollouts'

const ONE_SHOT = 'one-shot-thread'

const opened = {
  thread: {id: ONE_SHOT, path: null, forkedFromId: null},
  model: 'gpt-6.1-sol',
}

const ANSWERS = new Map(
  Object.entries({
    'thread/start': opened,
    'thread/fork': opened,
    'thread/read': {thread: {id: 'subagent', path: null, forkedFromId: null}},
    'thread/unsubscribe': {},
    'turn/start': {turn: {id: 'turn'}},
  } satisfies {[M in Method]?: ResponseOf<M>})
)

function fakeCodex(answer: Notification[]) {
  const listeners = new Set<(notification: Notification) => void>()
  const requests: {method: Method; params: unknown}[] = []
  const exited = Promise.withResolvers<void>()
  let closes = 0

  const server: Pick<AppServer, 'request' | 'listen' | 'close' | 'exited'> = {
    async request<M extends Method>(method: M, params: ParamsOf<M>) {
      requests.push({method, params})

      if (method === 'turn/start') {
        setTimeout(() => {
          for (const notification of answer) {
            for (const listener of listeners) listener(notification)
          }
        }, 0)
      }

      return ANSWERS.get(method) as ResponseOf<M>
    },
    listen(listener) {
      listeners.add(listener)

      return () => listeners.delete(listener)
    },
    async close() {
      closes += 1
      exited.resolve()
    },
    exited: exited.promise,
  }

  return {open: async () => server, requests, closes: () => closes}
}

const inTurn = {threadId: ONE_SHOT, turnId: 'turn'}

function delta(text: string): Notification {
  return {
    method: 'item/agentMessage/delta',
    params: {...inTurn, itemId: 'message', delta: text},
  }
}

const message: Notification = {
  method: 'item/completed',
  params: {
    ...inTurn,
    item: {type: 'agentMessage', id: 'message', text: 'Otters'},
  },
}

function turnEnded(
  status: 'completed' | 'failed',
  error: {message: string} | null = null
): Notification {
  return {
    method: 'turn/completed',
    params: {threadId: ONE_SHOT, turn: {id: 'turn', status, error}},
  }
}

const homes: string[] = []

afterEach(() => {
  for (const home of homes.splice(0)) {
    fs.rmSync(home, {recursive: true, force: true})
  }
})

function request(more: Partial<OneShotRequest> = {}): OneShotRequest {
  const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-one-shot-'))
  homes.push(configDir)

  return {
    model: 'gpt-6.1-sol',
    prompt: 'Summarize this conversation.',
    vendorProgram: {program: null, configDir},
    ...more,
  }
}

const notCanceled = new AbortController().signal

const NO_TOOLS = {
  web_search: 'disabled',
  'agents.enabled': false,
  'skills.bundled.enabled': false,
  'features.plugins': false,
  'features.apps': false,
  'features.shell_tool': false,
  'features.view_image': false,
  'features.sleep_tool': false,
  'features.goals': false,
  'features.image_generation': false,
}

it('answers in an ephemeral thread with no tools, read-only and never asking, handing on the message as Codex writes it, then drops the thread and stops Codex', async () => {
  const codex = fakeCodex([
    delta('Ott'),
    delta('ers'),
    message,
    turnEnded('completed'),
  ])

  const asked = request()
  const written: string[] = []

  const text = await runCodexOneShot(
    {open: codex.open, store: fakeStore().client},
    asked,
    notCanceled,
    written.push.bind(written)
  )

  expect(text).toBe('Otters')
  expect(written).toEqual(['Ott', 'ers'])
  expect(codex.requests).toEqual([
    {
      method: 'thread/start',
      params: {
        cwd: asked.vendorProgram.configDir,
        model: 'gpt-6.1-sol',
        approvalPolicy: 'never',
        sandbox: 'read-only',
        config: NO_TOOLS,
        ephemeral: true,
      },
    },
    {
      method: 'turn/start',
      params: {
        threadId: ONE_SHOT,
        input: [
          {
            type: 'text',
            text: 'Summarize this conversation.',
            text_elements: [],
          },
        ],
      },
    },
    {method: 'thread/unsubscribe', params: {threadId: ONE_SHOT}},
  ])
  expect(codex.closes()).toBeGreaterThan(0)
})

it('answers in an ephemeral fork of the Reply’s thread at its turn, with no tools, once the app’s copy of the thread and its Subagents is back on disk', async () => {
  const codex = fakeCodex([message, turnEnded('completed')])
  const store = fakeStore()
  const rollout = 'sessions/2026/12/12/rollout-thread.jsonl'
  const subagentRollout = 'sessions/2026/12/12/rollout-subagent.jsonl'

  await store.client.saveFiles(folderOf('thread'), [
    {path: rollout, base64: Buffer.from('thread\n').toString('base64')},
  ])
  await store.client.saveFiles(folderOf('subagent'), [
    {
      path: subagentRollout,
      base64: Buffer.from('subagent\n').toString('base64'),
    },
  ])

  const asked = request({
    fork: {
      sessionId: 'thread',
      messageId: 'reply-turn',
      subagentIds: ['subagent'],
    },
  })

  await runCodexOneShot(
    {open: codex.open, store: store.client},
    asked,
    notCanceled
  )

  const home = asked.vendorProgram.configDir

  expect(fs.readFileSync(path.join(home, rollout), 'utf8')).toBe('thread\n')
  expect(fs.readFileSync(path.join(home, subagentRollout), 'utf8')).toBe(
    'subagent\n'
  )
  expect(codex.requests.slice(0, 2)).toEqual([
    {method: 'thread/read', params: {threadId: 'subagent'}},
    {
      method: 'thread/fork',
      params: {
        threadId: 'thread',
        lastTurnId: 'reply-turn',
        cwd: home,
        model: 'gpt-6.1-sol',
        approvalPolicy: 'never',
        sandbox: 'read-only',
        config: NO_TOOLS,
        ephemeral: true,
        excludeTurns: true,
      },
    },
  ])
})

it('fails with Codex’s message when the turn fails, and still stops Codex', async () => {
  const codex = fakeCodex([
    turnEnded('failed', {message: 'You hit your limit.'}),
  ])

  await expect(
    runCodexOneShot(
      {open: codex.open, store: fakeStore().client},
      request(),
      notCanceled
    )
  ).rejects.toThrow('You hit your limit.')
  expect(codex.closes()).toBeGreaterThan(0)
})

it('stops Codex once main cancels, failing as stopped', async () => {
  const codex = fakeCodex([delta('Ott')])
  const cancel = new AbortController()
  const written: string[] = []

  const text = runCodexOneShot(
    {open: codex.open, store: fakeStore().client},
    request(),
    cancel.signal,
    written.push.bind(written)
  )

  await expect.poll(() => written).toEqual(['Ott'])
  cancel.abort()

  await expect(text).rejects.toThrow('ChatGPT stopped before it answered.')
})
