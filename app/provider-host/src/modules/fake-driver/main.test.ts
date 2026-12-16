import type {OneShotRequest, ReplyRequest} from '@uz/contract/host'
import type {UsageReport} from '@uz/contract/providers'

import {DEFAULT_TREE_TOOLS} from '@uz/contract/tools'
import {afterEach, expect, it, vi} from 'vitest'

import {createFakeDriver} from './main'

const WORDS_BEFORE_TROUBLE = 12

function asked(prompt: string, stream?: boolean): OneShotRequest {
  return {
    model: 'fake',
    prompt,
    vendorProgram: {program: null, configDir: '/fake'},
    ...(stream === undefined ? {} : {stream}),
  }
}

function summarize(prompt: string, signal = new AbortController().signal) {
  const deltas: string[] = []

  const answer = createFakeDriver({delayMs: 0}).runOneShot(
    asked(prompt, true),
    signal,
    delta => deltas.push(delta)
  )

  return {deltas, answer}
}

it('streams a Summary whose deltas join back to the answer it returns', async () => {
  const {deltas, answer} = summarize('Sum up this Thread.')
  const whole = await answer

  expect(deltas.length).toBeGreaterThan(WORDS_BEFORE_TROUBLE)
  expect(deltas.join('')).toBe(whole)
})

it('fails a Summary asked with /fail after streaming its first words', async () => {
  const {deltas, answer} = summarize('Sum up /fail')

  await expect(answer).rejects.toThrow('The fake Provider failed on purpose.')
  expect(deltas).toHaveLength(WORDS_BEFORE_TROUBLE)
})

it('holds a Summary asked with /hang after its first words until it is stopped', async () => {
  const stop = new AbortController()
  const {deltas, answer} = summarize('Sum up /hang', stop.signal)

  await expect(
    Promise.race([
      answer.then(() => 'ended').catch(() => 'ended'),
      new Promise(resolve => {
        setTimeout(resolve, 0, 'hanging')
      }),
    ])
  ).resolves.toBe('hanging')
  expect(deltas).toHaveLength(WORDS_BEFORE_TROUBLE)

  stop.abort()

  await expect(answer).rejects.toThrow('The fake Provider stopped.')
})

it('answers a one-shot that doesn’t stream with no deltas', async () => {
  const deltas: string[] = []

  await expect(
    createFakeDriver({delayMs: 0}).runOneShot(
      asked('Name this Tree.'),
      new AbortController().signal,
      delta => deltas.push(delta)
    )
  ).resolves.toBe('A fake one-shot answer.')
  expect(deltas).toEqual([])
})

const vendorProgram = {program: null, configDir: '/fake'}

function replyTo(text: string): ReplyRequest {
  return {
    treeId: '01a16096-00ad-7d3b-8205-6b76ddc26ce0',
    replyId: crypto.randomUUID(),
    model: 'fake',
    systemPrompt: '',
    prompt: {text, attachments: [], messageId: crypto.randomUUID()},
    vendorProgram,
    workingCopy: '/tree',
    session: null,
    thread: [],
    subagentIds: [],
    compactionSettings: {auto: true, threshold: null},
    systemPromptChanged: false,
    tools: DEFAULT_TREE_TOOLS,
    permissionMode: 'full-access',
    hiddenFolders: [],
    treesFolder: '/trees',
    workingCopiesFolder: '/working-copies',
    attachmentFolders: {own: '/tree-attachments/own', all: '/tree-attachments'},
    mcpServers: [],
    skills: [],
    skillRoots: [],
    grants: [],
  }
}

async function eventTypesAndEnd(
  driver: ReturnType<typeof createFakeDriver>,
  text: string
) {
  const events = await Array.fromAsync(driver.startReply(replyTo(text)))

  return {types: events.map(event => event.type), end: events.at(-1)}
}

it('fails each Reply signed-out at once after a sign-out, until it signs in again', async () => {
  const driver = createFakeDriver({delayMs: 0, signInAnswerMs: 0})

  await driver.signOut(vendorProgram)
  const signedOut = await eventTypesAndEnd(driver, 'Hi')

  expect(signedOut.types).toEqual(['RUN_STARTED', 'RUN_FINISHED'])
  expect(signedOut.end).toMatchObject({
    status: 'failed',
    failure: {code: 'signed-out'},
  })

  const steps = await Array.fromAsync(driver.signIn(vendorProgram))

  expect(steps.at(-1)).toMatchObject({outcome: 'connected'})
  expect((await eventTypesAndEnd(driver, 'Hi')).end).toMatchObject({
    status: 'complete',
  })
})

it('fails a Prompt with /wont-start at once, as a program that won’t start', async () => {
  const {types, end} = await eventTypesAndEnd(
    createFakeDriver({delayMs: 0}),
    'Try /wont-start'
  )

  expect(types).toEqual(['RUN_STARTED', 'RUN_FINISHED'])
  expect(end).toMatchObject({
    status: 'failed',
    failure: {code: 'program-wont-start'},
  })
})

afterEach(() => {
  vi.useRealTimers()
})

it('fails a Prompt with /limit at once as a reached limit, reporting the five-hour window full until its reset first', async () => {
  vi.useFakeTimers({toFake: ['Date'], now: new Date('2026-12-16T10:30:00Z')})
  const driver = createFakeDriver({delayMs: 0})
  const seen: (string | UsageReport)[] = []
  driver.onUsage(report => seen.push(report))
  const resetsAt = '2026-12-16T12:40:00.000Z'

  let end: unknown

  for await (const event of driver.startReply(replyTo('Try /limit'))) {
    seen.push(event.type)
    end = event
  }

  expect(end).toMatchObject({
    status: 'failed',
    failure: {
      code: 'limit-reached',
      message: 'The fake Provider’s limit is reached on purpose.',
      resetsAt,
    },
  })
  expect(seen).toEqual([
    'RUN_STARTED',
    {
      windows: [
        {
          id: 'five_hour',
          minutes: 300,
          model: null,
          usedPercent: 100,
          resetsAt,
        },
      ],
      partial: true,
      onCredits: false,
      readable: true,
    },
    'RUN_FINISHED',
  ])
})
