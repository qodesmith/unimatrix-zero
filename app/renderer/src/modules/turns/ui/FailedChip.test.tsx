import type {Command} from '@uz/contract/commands'
import type {Model, ProviderStatus} from '@uz/contract/providers'
import type {Reply, RunFailure} from '@uz/contract/turns'
import type {ReactNode} from 'react'

import {ConnectionsProvider} from '#modules/connections/main'
import {
  fakeBridge,
  providerStatus,
  refusedWith,
  startingState,
  withAnswers,
} from '#modules/test-main/main'
import {goOffline, goOnline} from '#modules/test-online/main'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {render} from 'vitest-browser-react'

import {FailedChip, LiveReplies, useTurns} from '../main'

const treeId = '01a16096-00ad-7d3b-8205-6b76ddc26ce0'
const replyId = '01a16096-00b0-7d3b-8205-6b76ddc26ce0'

const reply: Reply = {
  id: replyId,
  treeId,
  promptId: '01a16096-00af-7d3b-8205-6b76ddc26ce0',
  provider: 'claude',
  model: 'fake',
  status: 'failed',
  content: [],
  contextSize: null,
  contextWindow: null,
  failure: null,
  compacted: false,
  rebuilt: false,
  subagents: [],
  systemPromptId: '019ab3c0-5e1f-7000-8000-000000000001',
  files: [],
  createdAt: '2026-10-19T12:00:00.000Z',
}

let sent: Command[] = []

let saved: Reply[] = []

const gpt5: Model = {
  id: 'gpt-5',
  name: 'GPT-5',
  isDefault: true,
  resolvesTo: null,
  needsAppUpdate: false,
}

function fakeMain(
  claude: ProviderStatus['status'] = 'ready',
  chatgpt: ProviderStatus['status'] = 'not-connected'
) {
  return fakeBridge({
    greeting: () =>
      startingState({
        providers: [
          providerStatus('claude', {
            status: claude,
            signedOutBy: claude === 'signed-out' ? 'expiry' : null,
          }),
          providerStatus('chatgpt', {
            status: chatgpt,
            account:
              chatgpt === 'not-connected'
                ? null
                : {email: 'sam@example.com', plan: 'Plus'},
          }),
        ],
        models: {claude: [], chatgpt: [gpt5]},
      }),
    answers: {
      'tree.turns': () => ({
        ok: true,
        value: {prompts: [], replies: [...saved]},
      }),
      'provider.connect': () => ({ok: true, value: {}}),
      'reply.retry': ({replyId: retried}) => {
        const again: Reply = {
          ...reply,
          status: 'streaming',
          content: [],
          failure: null,
        }

        saved = saved.map(one => (one.id === retried ? again : one))

        return {ok: true, value: {reply: again}}
      },
    },
  })
}

let main = fakeMain()

beforeEach(() => {
  saved = []
  main = fakeMain()
  ;({sent} = main)
  globalThis.window.uz = main
})

function Providers({children}: {children: ReactNode}) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <ConnectionsProvider>
        <LiveReplies>{children}</LiveReplies>
      </ConnectionsProvider>
    </QueryClientProvider>
  )
}

function FailedReplies() {
  const turns = useTurns(treeId)

  return turns.data?.replies.flatMap(one =>
    one.status === 'failed' ? [<FailedChip key={one.id} reply={one} />] : []
  )
}

async function renderSaved(changes: Partial<Reply>) {
  saved = [{...reply, ...changes}]

  const screen = await render(<FailedReplies />, {wrapper: Providers})

  await expect
    .element(screen.getByRole('group', {name: 'Failed Reply'}))
    .toBeInTheDocument()

  return screen
}

function failed(failure: RunFailure): Partial<Reply> {
  return {
    status: 'failed',
    content: [{type: 'text', text: 'Half an answer'}],
    failure,
  }
}

it('says why a Reply failed, and nothing it wrote', async () => {
  const screen = await renderSaved(
    failed({code: 'fake-failure', message: 'Asked to fail'})
  )

  await expect.element(screen.getByText('Asked to fail')).toBeVisible()
  expect(screen.getByText('Half an answer').query()).toBeNull()
})

it('says only that a Reply failed when it has no reason', async () => {
  const screen = await renderSaved({
    status: 'failed',
    content: [{type: 'text', text: 'Half an answer'}],
    failure: null,
  })

  await expect.element(screen.getByText('Failed', {exact: true})).toBeVisible()
})

it('says how far a Prompt ran over the Provider’s cap, and offers no Retry', async () => {
  const screen = await renderSaved(
    failed({
      code: 'too-long',
      message: 'Input exceeds the maximum length of 1048576 characters.',
      promptChars: 1_240_000,
      maxPromptChars: 1_048_576,
    })
  )

  await expect
    .element(screen.getByText(/^Prompt too long · /))
    .toMatchTextContent(/· 1\D240\D000 characters, limit 1\D048\D576$/u)
  expect(screen.getByRole('button', {name: 'Retry'}).query()).toBeNull()
})

const lost: RunFailure = {code: 'connection-lost', message: 'ECONNRESET'}

it('retries a failed Reply in place, and gives way once main runs it again', async () => {
  const screen = await renderSaved(failed(lost))

  await expect.element(screen.getByText('Connection lost')).toBeVisible()
  await screen.getByRole('button', {name: 'Retry'}).click()

  expect(sent.filter(command => command.type === 'reply.retry')).toEqual([
    {type: 'reply.retry', treeId, replyId},
  ])
  await expect
    .element(screen.getByRole('group', {name: 'Failed Reply'}))
    .not.toBeInTheDocument()
})

it('shows why main refused a retry, beside the button', async () => {
  globalThis.window.uz = withAnswers(main, {
    'reply.retry': () => refusedWith('Connect Claude to retry.'),
  })
  const screen = await renderSaved(failed(lost))

  await screen.getByRole('button', {name: 'Retry'}).click()

  await expect
    .element(screen.getByText('Connect Claude to retry.'))
    .toBeVisible()
  await expect
    .element(screen.getByRole('button', {name: 'Retry'}))
    .toBeEnabled()
})

it('holds Retry while offline, saying so, and frees it once the connection is back', async () => {
  goOffline()
  const screen = await renderSaved(failed(lost))
  const retry = screen.getByRole('button', {name: 'Retry'})

  await expect.element(retry).toBeDisabled()
  await expect
    .element(screen.getByText('Offline · Retry waits for the connection'))
    .toBeVisible()

  goOnline()
  await expect.element(retry).toBeEnabled()
  expect(screen.getByText(/Offline/).query()).toBeNull()
})

it('holds Retry while Claude is signed out, saying how to free it, and opens sign-in from those words', async () => {
  main = fakeMain('signed-out')
  ;({sent} = main)
  globalThis.window.uz = main
  const screen = await renderSaved(failed(lost))

  await expect
    .element(screen.getByRole('button', {name: 'Retry'}))
    .toBeDisabled()

  await screen
    .getByRole('button', {name: 'Sign in to Claude again to retry'})
    .click()

  await expect
    .element(screen.getByRole('dialog', {name: 'Sign in to Claude again'}))
    .toBeVisible()
})

function withChatgpt(status: ProviderStatus['status']) {
  main = fakeMain('ready', status)
  ;({sent} = main)
  globalThis.window.uz = main
}

function retries() {
  return sent.flatMap(command =>
    command.type === 'reply.retry' ? [command] : []
  )
}

describe('a Reply refused for a reached limit', () => {
  /** Local times, so the words don't depend on the machine's time zone. */
  const NOW = new Date(2026, 9, 19, 12, 0).getTime()

  const refused = failed({
    code: 'limit-reached',
    message: '5-hour limit',
    resetsAt: new Date(2026, 9, 19, 12, 1).toISOString(),
  })

  beforeEach(() => {
    vi.useFakeTimers({toFake: ['Date', 'setInterval', 'clearInterval']})
    vi.setSystemTime(NOW)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('runs again, until the reset, on the other Provider’s Model, offering no plain Retry', async () => {
    withChatgpt('ready')
    const screen = await renderSaved(refused)

    await expect
      .element(screen.getByText('Limit reached · back at 12:01pm'))
      .toBeVisible()
    expect(screen.getByRole('button', {name: 'Retry'}).query()).toBeNull()

    await screen.getByRole('button', {name: 'Retry with GPT-5'}).click()

    expect(retries()).toEqual([
      {
        type: 'reply.retry',
        treeId,
        replyId,
        model: {provider: 'chatgpt', model: 'gpt-5'},
      },
    ])
  })

  it('offers plain Retry on its own Model once the limit resets, by itself', async () => {
    withChatgpt('ready')
    const screen = await renderSaved(refused)

    await expect
      .element(screen.getByRole('button', {name: 'Retry with GPT-5'}))
      .toBeVisible()

    vi.advanceTimersByTime(75_000)

    await expect.element(screen.getByText('Limit reached')).toBeVisible()
    await expect
      .element(screen.getByRole('button', {name: 'Retry with GPT-5'}))
      .not.toBeInTheDocument()

    await screen.getByRole('button', {name: 'Retry'}).click()

    expect(retries()).toEqual([{type: 'reply.retry', treeId, replyId}])
  })

  it('holds Retry with while the other Provider is starting, saying so', async () => {
    withChatgpt('starting')
    const screen = await renderSaved(refused)

    await expect
      .element(screen.getByRole('button', {name: 'Retry with GPT-5'}))
      .toBeDisabled()
    await expect.element(screen.getByText('ChatGPT is starting…')).toBeVisible()
  })

  it('offers nothing to retry before the reset when the other Provider isn’t connected', async () => {
    const screen = await renderSaved(refused)

    await expect
      .element(screen.getByText('Limit reached · back at 12:01pm'))
      .toBeVisible()
    expect(screen.getByRole('button').query()).toBeNull()
  })
})
