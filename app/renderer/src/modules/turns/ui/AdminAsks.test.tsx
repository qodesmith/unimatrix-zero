import type {ReplyStore} from '../live-replies'
import type {Bridge} from '@uz/contract/bridge'
import type {Command} from '@uz/contract/commands'
import type {AppEvent} from '@uz/contract/events'
import type {Reply} from '@uz/contract/turns'
import type {ReactNode} from 'react'

import {ConnectionsProvider} from '#modules/connections/main'
import {CAPABILITIES} from '#modules/test-providers/main'
import {TreeFilesProvider} from '#modules/tree-files/main'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {DEFAULT_LAYOUT} from '@uz/contract/layout'
import {DEFAULT_SETTINGS} from '@uz/contract/settings'
import {PRESETS} from '@uz/contract/system-prompts'
import {BUILT_IN_THEMES} from '@uz/contract/theme'
import {useEffect} from 'react'
import {beforeEach, expect, it} from 'vitest'
import {render} from 'vitest-browser-react'
import {userEvent} from 'vitest/browser'

import {LiveReplies, ReplyView, useTurns} from '../main'
import {useReplyStore} from '../use-live-reply'

const treeId = '01a16096-00ad-7d3b-8205-6b76ddc26ce0'
const replyId = '01a16096-00b0-7d3b-8205-6b76ddc26ce0'
const ids = {treeId, replyId}

const COMMAND = 'dscacheutil -flushcache'
const PASSWORD_LABEL = 'Your computer’s password'

const reply: Reply = {
  id: replyId,
  treeId,
  promptId: '01a16096-00af-7d3b-8205-6b76ddc26ce0',
  provider: 'claude',
  model: 'fake',
  status: 'streaming',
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

const sent: Command[] = []

let answering: {resolve: () => void} | null = null

function fakeMain() {
  const listeners = new Set<(event: AppEvent) => void>()

  const bridge: Bridge = {
    send: (async (command: Command) => {
      sent.push(command)

      if (command.type === 'tree.turns') {
        return {ok: true, value: {prompts: [], replies: [reply]}}
      }

      if (command.type === 'reply.answer-admin-ask') {
        await new Promise<void>(resolve => {
          answering = {resolve}
        })

        return {ok: true, value: {}}
      }

      return {
        ok: false,
        error: {code: 'not-found', message: 'Not in this test'},
      }
    }) as Bridge['send'],
    subscribe: listener => {
      listeners.add(listener)
      listener({
        type: 'SNAPSHOT',
        app: {version: '0.0.0'},
        replies: [],
        approvals: [],
        adminAsks: [],
        providers: [
          {
            provider: 'claude',
            status: 'ready',
            account: null,
            capabilities: CAPABILITIES.claude,
            sandbox: null,
            signedOutBy: null,
            program: null,
          },
          {
            provider: 'chatgpt',
            status: 'not-connected',
            account: null,
            capabilities: null,
            sandbox: null,
            signedOutBy: null,
            program: null,
          },
        ],
        models: {claude: [], chatgpt: []},
        usage: {claude: null, chatgpt: null},
        lastModel: null,
        signIn: null,
        settings: DEFAULT_SETTINGS,
        systemPrompts: {entries: [...PRESETS]},
        mcpServers: {entries: []},
        mcpServerStatus: [],
        missingPrograms: [],
        skills: {folders: [], plugins: []},
        disk: {level: 'ok'},
        crash: null,
        layout: DEFAULT_LAYOUT,
        themes: BUILT_IN_THEMES,
      })

      return () => listeners.delete(listener)
    },
    registerDroppedFile: async () => ({ok: true, id: crypto.randomUUID()}),
  }

  function publish(...events: AppEvent[]) {
    for (const event of events) {
      for (const listener of listeners) listener(event)
    }
  }

  return {...bridge, publish}
}

let main = fakeMain()
let store: ReplyStore | null = null

beforeEach(() => {
  sent.length = 0
  answering = null
  store = null
  main = fakeMain()
  globalThis.window.uz = main
})

function StoreProbe() {
  const live = useReplyStore()

  useEffect(() => {
    store = live
  }, [live])

  return null
}

function Providers({children}: {children: ReactNode}) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <ConnectionsProvider>
        <LiveReplies>
          <StoreProbe />
          <TreeFilesProvider>{children}</TreeFilesProvider>
        </LiveReplies>
      </ConnectionsProvider>
    </QueryClientProvider>
  )
}

function SavedReplies() {
  const turns = useTurns(treeId)

  return turns.data?.replies.map(one => <ReplyView key={one.id} reply={one} />)
}

async function renderReply(...events: AppEvent[]) {
  const screen = await render(<SavedReplies />, {wrapper: Providers})

  await expect
    .element(screen.getByRole('article', {name: 'Reply'}))
    .toBeInTheDocument()
  main.publish({...ids, type: 'RUN_STARTED'}, ...events)

  return screen
}

function asked(asksPassword: boolean, askId = 'ask-1'): AppEvent {
  return {
    ...ids,
    type: 'ADMIN_ASK_REQUESTED',
    askId,
    command: COMMAND,
    asksPassword,
  }
}

function resolved(answer: 'allowed' | 'denied'): AppEvent {
  return {...ids, type: 'ADMIN_ASK_RESOLVED', askId: 'ask-1', answer}
}

type Screen = Awaited<ReturnType<typeof renderReply>>

function card(screen: Screen) {
  return screen.getByRole('group', {name: 'Admin card'})
}

function answersSent() {
  return sent.filter(one => one.type === 'reply.answer-admin-ask')
}

it('says the AI wants to run the command it names with full control of the computer, asks for the computer’s password in a hidden field, and offers no Always allow', async () => {
  const screen = await renderReply(asked(true))

  await expect
    .element(
      card(screen).getByText(
        'The AI wants to run this command with full control of your computer'
      )
    )
    .toBeVisible()
  await expect.element(card(screen).getByText(COMMAND)).toBeVisible()
  await expect
    .element(
      card(screen).getByText(
        'With full control, it could change or delete anything on this computer.'
      )
    )
    .toBeVisible()
  await expect
    .element(card(screen).getByLabelText(PASSWORD_LABEL))
    .toHaveAttribute('type', 'password')
  await expect
    .element(
      card(screen).getByText(
        'The one you use to sign in to this computer. It’s used for this one command and never saved.'
      )
    )
    .toBeVisible()
  expect(screen.getByRole('button', {name: /always/i}).query()).toBeNull()
  expect(screen.getByText(/Windows/u).query()).toBeNull()
})

const WRONG = 'That password wasn’t right. Try again.'

it('says the last password was wrong on the card that asks again, and not on a first ask', async () => {
  const screen = await renderReply(asked(true), {
    ...ids,
    type: 'ADMIN_ASK_REQUESTED',
    askId: 'ask-2',
    command: 'reboot',
    asksPassword: true,
    again: true,
  })

  await expect.element(screen.getByText(WRONG)).toBeVisible()
  expect(screen.getByText(WRONG).all()).toHaveLength(1)
  expect(
    card(screen).filter({hasText: 'reboot'}).getByText(WRONG).all()
  ).toHaveLength(1)
})

it('holds Allow until a password is typed, and never holds Deny for one', async () => {
  const screen = await renderReply(asked(true))
  const allow = card(screen).getByRole('button', {name: 'Allow'})

  await expect.element(allow).toBeDisabled()
  await expect
    .element(card(screen).getByRole('button', {name: 'Deny'}))
    .toBeEnabled()

  await card(screen).getByLabelText(PASSWORD_LABEL).fill('hunter2')

  await expect.element(allow).toBeEnabled()
})

it('Allow sends the password with the answer, empties and holds the card while it goes, and the card collapses to ✓ allowed with the command', async () => {
  const screen = await renderReply(asked(true))
  const field = card(screen).getByLabelText(PASSWORD_LABEL)

  await field.fill('hunter2')
  await card(screen).getByRole('button', {name: 'Allow'}).click()

  expect(answersSent()).toEqual([
    {
      type: 'reply.answer-admin-ask',
      treeId,
      replyId,
      askId: 'ask-1',
      decision: {answer: 'allow', password: 'hunter2'},
    },
  ])
  await expect.element(field).toHaveValue('')
  await expect.element(field).toBeDisabled()

  for (const name of ['Allow', 'Deny']) {
    await expect
      .element(card(screen).getByRole('button', {name}))
      .toBeDisabled()
  }

  answering?.resolve()
  main.publish(resolved('allowed'))

  await expect
    .element(screen.getByText('✓ allowed', {exact: true}))
    .toBeVisible()
  await expect
    .element(screen.getByText(`run with full control: ${COMMAND}`))
    .toBeVisible()
  expect(card(screen).query()).toBeNull()
})

it('keeps the password out of the live Reply state and out of the page once it is sent', async () => {
  const screen = await renderReply(asked(true))

  await card(screen).getByLabelText(PASSWORD_LABEL).fill('hunter2')

  expect(JSON.stringify(store?.state)).toContain(COMMAND)
  expect(JSON.stringify(store?.state)).not.toContain('hunter2')

  await card(screen).getByRole('button', {name: 'Allow'}).click()
  await expect.poll(answersSent).toHaveLength(1)

  function typedAnywhere() {
    return [
      JSON.stringify(store?.state),
      document.body.innerHTML,
      ...[...document.querySelectorAll('input')].map(input => input.value),
    ].some(text => text.includes('hunter2'))
  }

  await expect.poll(typedAnywhere).toBe(false)

  answering?.resolve()
  main.publish(resolved('allowed'))

  await expect
    .element(screen.getByText('✓ allowed', {exact: true}))
    .toBeVisible()
  expect(typedAnywhere()).toBe(false)
})

it('allows on Enter in the password field', async () => {
  const screen = await renderReply(asked(true))
  const field = card(screen).getByLabelText(PASSWORD_LABEL)

  await field.fill('hunter2')
  await field.click()
  await userEvent.keyboard('{Enter}')

  expect(answersSent()).toMatchObject([
    {decision: {answer: 'allow', password: 'hunter2'}},
  ])
})

it('Deny sends no password, typed or not, and the card collapses to ✕ denied with the command', async () => {
  const screen = await renderReply(asked(true))

  await card(screen).getByLabelText(PASSWORD_LABEL).fill('hunter2')
  await card(screen).getByRole('button', {name: 'Deny'}).click()

  expect(answersSent()).toEqual([
    {
      type: 'reply.answer-admin-ask',
      treeId,
      replyId,
      askId: 'ask-1',
      decision: {answer: 'deny'},
    },
  ])

  answering?.resolve()
  main.publish(resolved('denied'))

  await expect
    .element(screen.getByText('✕ denied', {exact: true}))
    .toBeVisible()
  await expect
    .element(screen.getByText(`run with full control: ${COMMAND}`))
    .toBeVisible()
  expect(card(screen).query()).toBeNull()
})

it('asks for no password where Windows asks next: it says so, and Allow goes at once with none and holds the buttons while it goes', async () => {
  const screen = await renderReply(asked(false))

  await expect
    .element(card(screen).getByText('Windows will ask you to confirm next.'))
    .toBeVisible()
  await expect
    .element(
      card(screen).getByText(
        'If Windows asks for an administrator’s password, the command runs as that administrator and may not reach your own files and settings.'
      )
    )
    .toBeVisible()
  expect(screen.getByLabelText(PASSWORD_LABEL).query()).toBeNull()

  await card(screen).getByRole('button', {name: 'Allow'}).click()

  expect(answersSent()).toEqual([
    {
      type: 'reply.answer-admin-ask',
      treeId,
      replyId,
      askId: 'ask-1',
      decision: {answer: 'allow', password: null},
    },
  ])

  for (const name of ['Allow', 'Deny']) {
    await expect
      .element(card(screen).getByRole('button', {name}))
      .toBeDisabled()
  }
})

it('says the Reply waits for you while an admin command card waits, not that it is writing', async () => {
  const screen = await renderReply()

  await expect.element(screen.getByText('Writing…')).toBeVisible()

  main.publish(asked(true))

  await expect.element(screen.getByText('Waiting for you')).toBeVisible()
  expect(screen.getByText('Writing…').query()).toBeNull()

  main.publish(resolved('allowed'))

  await expect.element(screen.getByText('Writing…')).toBeVisible()
})

it('puts the card where the Reply had got to when the AI asked', async () => {
  const screen = await renderReply(
    {...ids, type: 'TEXT_DELTA', delta: 'Before the command.'},
    {...ids, type: 'TOOL_CALL_START', toolCallId: 'tool-1', toolName: 'Bash'},
    asked(true),
    {...ids, type: 'TEXT_DELTA', delta: 'After the command.'}
  )

  const tool = screen.getByRole('group', {name: 'Tool call Bash'}).element()
  const after = screen.getByText('After the command.').element()
  const asking = card(screen).element()

  const order = [...document.querySelectorAll('*')]

  expect(order.indexOf(asking)).toBeGreaterThan(order.indexOf(tool))
  expect(order.indexOf(after)).toBeGreaterThan(order.indexOf(asking))
})
