import type {OneShotMessage, OneShotQuery} from './one-shot'
import type {SessionEntry} from '@uz/contract/host'

import {fakeStore} from '#modules/test-store/main'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {expect, it} from 'vitest'

import {runClaudeOneShot} from './one-shot'
import {projectKeyOf} from './transcripts'

const request = {
  model: 'haiku',
  prompt: 'Name this conversation.',
  vendorProgram: {
    program: {
      path: '/programs/claude',
      build: {url: 'https://example.com/claude', sha256: '', size: 0},
    },
    configDir: '/claude',
  },
}

function fakeClaude(
  messages: OneShotMessage[],
  exited: Promise<void> = Promise.resolve()
) {
  const asked: Parameters<OneShotQuery>[0][] = []
  const closed = Promise.withResolvers<void>()
  let closes = 0
  let exiting = false

  async function* run() {
    yield* messages
    exiting = true
    await Promise.race([exited, closed.promise])
  }

  function query(params: Parameters<OneShotQuery>[0]) {
    asked.push(params)

    return Object.assign(run(), {
      close() {
        closes += 1
        closed.resolve()
      },
    })
  }

  return {query, asked, closes: () => closes, exiting: () => exiting}
}

const notCanceled = new AbortController().signal

const answered: OneShotMessage[] = [
  {type: 'system'},
  {type: 'assistant'},
  {type: 'result', subtype: 'success', is_error: false, result: 'Otters'},
]

it('asks claude once, with no tools, settings or saved session and the prompt delivered as written, and answers with the result', async () => {
  const claude = fakeClaude(answered)

  const text = await runClaudeOneShot(
    {query: claude.query, env: {PATH: '/bin'}, store: fakeStore().client},
    request,
    notCanceled
  )

  expect(text).toBe('Otters')
  expect(claude.asked).toEqual([
    {
      prompt: 'Name this conversation.',
      options: {
        pathToClaudeCodeExecutable: '/programs/claude',
        env: expect.objectContaining({
          PATH: '/bin',
          CLAUDE_CONFIG_DIR: '/claude',
        }),
        cwd: '/claude',
        settingSources: [],
        settings: {autoMemoryEnabled: false},
        tools: [],
        strictMcpConfig: true,
        mcpServers: {},
        persistSession: false,
        maxTurns: 1,
        verbatimPrompts: true,
        includePartialMessages: true,
        model: 'haiku',
      },
    },
  ])
})

it('rejects with the message of a success result marked as an error', async () => {
  const claude = fakeClaude([
    {type: 'system'},
    {type: 'result', subtype: 'success', is_error: true, result: 'Limit hit.'},
  ])

  await expect(
    runClaudeOneShot(
      {query: claude.query, env: {}, store: fakeStore().client},
      request,
      notCanceled
    )
  ).rejects.toThrow('Limit hit.')
})

it('answers only once claude has exited by itself', async () => {
  const exit = Promise.withResolvers<void>()
  const claude = fakeClaude(answered, exit.promise)

  const text = runClaudeOneShot(
    {query: claude.query, env: {}, store: fakeStore().client},
    request,
    notCanceled
  )

  await expect(
    Promise.race([
      text,
      new Promise(resolve => {
        setTimeout(resolve, 0, 'exiting')
      }),
    ])
  ).resolves.toBe('exiting')

  exit.resolve()

  await expect(text).resolves.toBe('Otters')
})

it('ends a claude that hangs once main cancels the one-shot', async () => {
  const hung = Promise.withResolvers<void>().promise
  const claude = fakeClaude([{type: 'system'}], hung)
  const cancel = new AbortController()

  const text = runClaudeOneShot(
    {query: claude.query, env: {}, store: fakeStore().client},
    request,
    cancel.signal
  )

  cancel.abort()

  await expect(text).rejects.toThrow('Claude ended without an answer.')
})

it('lets claude exit by itself when the cancel comes after its answer', async () => {
  const exit = Promise.withResolvers<void>()
  const claude = fakeClaude(answered, exit.promise)
  const cancel = new AbortController()

  const text = runClaudeOneShot(
    {query: claude.query, env: {}, store: fakeStore().client},
    request,
    cancel.signal
  )

  await expect.poll(() => claude.exiting()).toBe(true)
  cancel.abort()
  exit.resolve()

  await expect(text).resolves.toBe('Otters')
  expect(claude.closes()).toBe(0)
})

function textDelta(text: string): OneShotMessage {
  return {
    type: 'stream_event',
    event: {
      type: 'content_block_delta',
      index: 0,
      delta: {type: 'text_delta', text},
    },
  }
}

it('hands on the answer’s text as claude writes it, not its thinking, and answers with the whole', async () => {
  const claude = fakeClaude([
    {type: 'system'},
    {
      type: 'stream_event',
      event: {
        type: 'content_block_delta',
        index: 0,
        delta: {
          type: 'thinking_delta',
          thinking: 'Hmm',
          estimated_tokens: null,
        },
      },
    },
    textDelta('Ott'),
    textDelta('ers'),
    {type: 'result', subtype: 'success', is_error: false, result: 'Otters'},
  ])

  const written: string[] = []

  const text = await runClaudeOneShot(
    {query: claude.query, env: {}, store: fakeStore().client},
    request,
    notCanceled,
    delta => written.push(delta)
  )

  expect(written).toEqual(['Ott', 'ers'])
  expect(text).toBe('Otters')
})

function entry(uuid: string): SessionEntry {
  return {type: 'user', uuid}
}

it('answers in a fork of the Reply’s session read from the app’s copy through the served entry, keeping nothing of the fork', async () => {
  const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-one-shot-'))
  const store = fakeStore()
  const projectKey = projectKeyOf(configDir)
  const session = {projectKey, sessionId: 'thread'}

  try {
    await store.client.append(session, [entry('a'), entry('b'), entry('c')])
    const claude = fakeClaude(answered)

    await runClaudeOneShot(
      {query: claude.query, env: {}, store: store.client},
      {
        ...request,
        vendorProgram: {...request.vendorProgram, configDir},
        fork: {
          sessionId: 'thread',
          messageId: 'b',
          servedThrough: 'b',
          subagentIds: [],
        },
      },
      notCanceled
    )

    const options = claude.asked[0]?.options

    expect(options).toMatchObject({
      tools: [],
      resume: 'thread',
      forkSession: true,
      resumeSessionAt: 'b',
    })
    expect(options).not.toHaveProperty('persistSession')

    const appCopy = options?.sessionStore

    await expect(
      appCopy?.load({projectKey: 'elsewhere', sessionId: 'thread'})
    ).resolves.toEqual([entry('a'), entry('b')])

    await appCopy?.append({projectKey, sessionId: 'thread'}, [entry('d')])
    await appCopy?.append({projectKey, sessionId: 'fork'}, [entry('d')])

    expect(store.entriesOf(projectKey, 'thread')).toEqual([
      entry('a'),
      entry('b'),
      entry('c'),
    ])
    expect(store.entriesOf(projectKey, 'fork')).toEqual([])
  } finally {
    fs.rmSync(configDir, {recursive: true, force: true})
  }
})
