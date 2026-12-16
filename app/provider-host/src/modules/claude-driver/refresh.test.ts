import type {QueryFn} from './session'
import type {Query, SDKUserMessage} from '@anthropic-ai/claude-agent-sdk'
import type {SignInRequest} from '@uz/contract/host'
import type {UsageReport} from '@uz/contract/providers'

import {heldIdle} from '#modules/test-idle/main'
import {fakeStore} from '#modules/test-store/main'
import {fromPartial} from '@total-typescript/shoehorn'
import {expect, it} from 'vitest'

import {createClaudeDriver} from './main'
import {USAGE_READ} from './usage'

const ANSWER = {
  rate_limits: {
    five_hour: {utilization: 3, resets_at: '2026-12-16T03:40:00.312412+00:00'},
    seven_day: {utilization: 54, resets_at: '2026-12-18T03:00:00.312432+00:00'},
  },
}

const READ: UsageReport = {
  windows: [
    {
      id: 'five_hour',
      minutes: 300,
      model: null,
      usedPercent: 3,
      resetsAt: '2026-12-16T03:40:00.312Z',
    },
    {
      id: 'seven_day',
      minutes: 10_080,
      model: null,
      usedPercent: 54,
      resetsAt: '2026-12-18T03:00:00.312Z',
    },
  ],
  partial: false,
  onCredits: false,
  readable: true,
}

const vendorProgram: SignInRequest = {
  program: {
    // No such file, so a sign-out's `claude auth logout` fails once the sessions closed.
    path: '/no-such-folder/claude',
    build: {url: 'https://example.com/claude', sha256: '', size: 0},
  },
  configDir: '/data/providers/claude',
}

interface Opened {
  options: Parameters<QueryFn>[0]['options']
  prompted: number
  inputEnded: boolean
  closedThroughSdk: boolean
  reads: number
  exit: () => void
}

/**
 * A `claude` sent no Prompt, which exits once its input ends unless
 * `holdExit`. Each read waits on `answers` when it holds one.
 */
function fakeClaudes({
  holdExit = false,
  hasRead = true,
}: {holdExit?: boolean; hasRead?: boolean} = {}) {
  const opened: Opened[] = []
  const answers: (() => Promise<typeof ANSWER>)[] = []

  function query({prompt, options}: Parameters<QueryFn>[0]) {
    const exited = Promise.withResolvers<IteratorResult<never>>()

    const claude: Opened = {
      options,
      prompted: 0,
      inputEnded: false,
      closedThroughSdk: false,
      reads: 0,
      exit: () => exited.resolve({done: true, value: undefined}),
    }

    opened.push(claude)

    // The app never hands a held `claude` a string.
    async function readInput(input: string | AsyncIterable<SDKUserMessage>) {
      for await (const _message of input) claude.prompted += 1

      claude.inputEnded = true

      if (!holdExit) claude.exit()
    }

    void readInput(prompt)

    return fromPartial<Query>({
      ...(hasRead && {
        async [USAGE_READ]() {
          claude.reads += 1

          const answer = answers.shift()

          return answer ? answer() : ANSWER
        },
      }),
      close() {
        claude.closedThroughSdk = true
        claude.exit()
      },
      async return() {
        return {done: true, value: undefined}
      },
      async next() {
        return exited.promise
      },
      [Symbol.asyncIterator]() {
        return this
      },
    })
  }

  return {query: query satisfies QueryFn, opened, answers}
}

function setUp(claudes: ReturnType<typeof fakeClaudes>) {
  const idle = heldIdle()
  const refreshIdle = heldIdle()

  const driver = createClaudeDriver({
    store: fakeStore().client,
    query: claudes.query,
    env: {PATH: process.env.PATH ?? ''},
    hasDeveloperTools: async () => true,
    whenIdle: idle.whenIdle,
    refreshIdle: refreshIdle.whenIdle,
  })

  const reports: UsageReport[] = []
  driver.onUsage(report => reports.push(report))

  return {driver, reports, refreshIdle}
}

it('starts no `claude` for a read the user didn’t ask for while none is open', async () => {
  const claudes = fakeClaudes()
  const {driver, reports} = setUp(claudes)

  await driver.readUsage(vendorProgram, false)

  expect(claudes.opened).toEqual([])
  expect(reports).toEqual([])
})

it('reads on a `claude` of its own when asked, in the app’s config folder, sending no Prompt, and reads on it again while it stays open', async () => {
  const claudes = fakeClaudes()
  const {driver, reports} = setUp(claudes)

  await driver.readUsage(vendorProgram, true)
  await driver.readUsage(vendorProgram, false)
  await driver.readUsage(vendorProgram, true)

  expect(reports).toEqual([READ, READ, READ])
  expect(claudes.opened).toHaveLength(1)
  const [claude] = claudes.opened
  expect(claude?.reads).toBe(3)
  expect(claude?.prompted).toBe(0)
  expect(claude?.options).toMatchObject({
    cwd: vendorProgram.configDir,
    settingSources: [],
    env: {CLAUDE_CONFIG_DIR: vendorProgram.configDir},
  })
})

it('closes its `claude` once idle by ending its input and waiting for it to exit, never while a read is in flight', async () => {
  const claudes = fakeClaudes({holdExit: true})
  const {driver, refreshIdle} = setUp(claudes)
  const answer = Promise.withResolvers<typeof ANSWER>()
  claudes.answers.push(async () => answer.promise)

  const reading = driver.readUsage(vendorProgram, true)
  await expect.poll(() => claudes.opened[0]?.reads).toBe(1)
  refreshIdle.pass()
  answer.resolve(ANSWER)
  await reading

  const [claude] = claudes.opened
  expect(claude?.inputEnded).toBe(false)

  refreshIdle.pass()
  await expect.poll(() => claude?.inputEnded).toBe(true)
  claude?.exit()

  await driver.readUsage(vendorProgram, true)

  expect(claudes.opened).toHaveLength(2)
  expect(claude?.closedThroughSdk).toBe(false)
})

it('closes its `claude`, and one whose read failed, at once before a sign-out', async () => {
  const claudes = fakeClaudes()
  const {driver} = setUp(claudes)
  claudes.answers.push(async () => {
    throw new Error('Query closed before response received')
  })
  await expect(driver.readUsage(vendorProgram, true)).rejects.toThrow(
    'Query closed before response received'
  )
  await driver.readUsage(vendorProgram, true)

  await expect(driver.signOut(vendorProgram)).rejects.toThrow('ENOENT')

  expect(claudes.opened.map(claude => claude.inputEnded)).toEqual([true, true])
})

it('says the Provider can no longer be read once the SDK drops the experimental read', async () => {
  const claudes = fakeClaudes({hasRead: false})
  const {driver, reports} = setUp(claudes)

  await driver.readUsage(vendorProgram, true)

  expect(reports).toEqual([
    {windows: [], partial: true, onCredits: false, readable: false},
  ])
})

it('fails a read with what went wrong, keeps its `claude` open until idle, and reads next on a fresh one', async () => {
  const claudes = fakeClaudes()
  const {driver, reports, refreshIdle} = setUp(claudes)
  claudes.answers.push(async () => {
    throw new Error('Query closed before response received')
  })

  await expect(driver.readUsage(vendorProgram, true)).rejects.toThrow(
    'Query closed before response received'
  )
  await driver.readUsage(vendorProgram, true)

  expect(reports).toEqual([READ])
  const [failed, fresh] = claudes.opened
  expect(failed?.reads).toBe(1)
  expect(fresh?.reads).toBe(1)
  expect(failed?.inputEnded).toBe(false)

  refreshIdle.pass()
  await expect.poll(() => failed?.inputEnded).toBe(true)
})
