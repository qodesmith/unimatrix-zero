import type {Bridge} from '@uz/contract/bridge'
import type {Command} from '@uz/contract/commands'
import type {AppEvent} from '@uz/contract/events'
import type {Reply, Subagent} from '@uz/contract/turns'
import type {ReactNode} from 'react'
import type {Locator} from 'vitest/browser'

import {ConnectionsProvider} from '#modules/connections/main'
import {goOffline, goOnline} from '#modules/test-online/main'
import {CAPABILITIES} from '#modules/test-providers/main'
import {followColorScheme} from '#modules/theme/main'
import {TreeFilesProvider} from '#modules/tree-files/main'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {EventSchema} from '@uz/contract/events'
import {DEFAULT_LAYOUT} from '@uz/contract/layout'
import {DEFAULT_SETTINGS} from '@uz/contract/settings'
import {PRESETS} from '@uz/contract/system-prompts'
import {BUILT_IN_THEMES} from '@uz/contract/theme'
import {afterEach, beforeEach, expect, it, onTestFinished, vi} from 'vitest'
import {render} from 'vitest-browser-react'
import {userEvent} from 'vitest/browser'

import recording from '../fake-reply.json'
import {LiveReplies, ReplyView, useTurns} from '../main'

const events: AppEvent[] = recording.map(event => EventSchema.parse(event))

const [first] = events

if (!first || !('replyId' in first)) throw new Error('The recording is empty')

const {treeId, replyId} = first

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

let saved: Reply[] = []

function fakeMain() {
  const listeners = new Set<(event: AppEvent) => void>()

  const bridge: Bridge = {
    send: (async (command: Command) => {
      sent.push(command)

      if (command.type === 'tree.turns') {
        return {ok: true, value: {prompts: [], replies: [...saved]}}
      }

      if (command.type === 'image.load') {
        return {
          ok: true,
          value: {
            dataUrl:
              'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
          },
        }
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
        models: {
          claude: [
            {
              id: 'opus',
              name: 'Opus',
              isDefault: true,
              resolvesTo: 'opus-4-7',
              needsAppUpdate: false,
            },
          ],
          chatgpt: [],
        },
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

  function publish(event: AppEvent) {
    for (const listener of listeners) listener(event)
  }

  return {...bridge, publish}
}

let main = fakeMain()

beforeEach(() => {
  sent.length = 0
  saved = []
  main = fakeMain()
  globalThis.window.uz = main
})

afterEach(() => {
  vi.useRealTimers()
})

function Providers({children}: {children: ReactNode}) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <ConnectionsProvider>
        <LiveReplies>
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

function savedReply(id: string, changes: Partial<Reply>): Reply {
  return {...reply, id, ...changes}
}

async function renderSaved(...replies: Partial<Reply>[]) {
  saved = replies.map((changes, nth) =>
    savedReply(nth === 0 ? replyId : crypto.randomUUID(), changes)
  )

  const screen = await render(<SavedReplies />, {wrapper: Providers})

  await expect
    .element(screen.getByRole('article', {name: 'Reply'}).first())
    .toBeInTheDocument()

  return screen
}

function stream(from: number, upTo: number) {
  vi.useFakeTimers({toFake: ['Date']})

  for (const [nth, event] of events.slice(from, upTo).entries()) {
    vi.setSystemTime(1000 + 100 * (from + nth + 1))
    main.publish(event)
  }
}

function before(type: AppEvent['type'], nth = 0) {
  return (
    events.flatMap((event, index) => (event.type === type ? [index] : []))[
      nth
    ] ?? events.length
  )
}

async function replay(upTo = before('RUN_FINISHED')) {
  const screen = await renderSaved({})

  stream(0, upTo)

  return screen
}

function colorOf(text: Locator) {
  return getComputedStyle(text.element()).color
}

function visibleOrder(article: Element) {
  return [
    ...article.querySelectorAll('p, [data-slot="collapsible"], [role="group"]'),
  ].map(node => node.textContent.slice(0, 20))
}

it('shows the thinking live and collapsed, then how long it took', async () => {
  const screen = await replay(before('TEXT_DELTA'))
  const thinking = screen.getByText('Thinking…')

  await expect.element(thinking).toBeVisible()
  await expect.element(screen.getByText(/The user wants/)).not.toBeVisible()

  await thinking.click()
  await expect
    .element(screen.getByText(/The user wants to see the fake Provider/))
    .toBeVisible()

  stream(before('TEXT_DELTA'), before('TOOL_CALL_START'))

  await expect.element(screen.getByText('Thought for 4s')).toBeVisible()
  await expect.element(screen.getByText('Thinking…')).not.toBeInTheDocument()
})

it('renders the tool call inline, between the text before and after it', async () => {
  const screen = await replay()
  const toolCall = screen.getByRole('group', {name: 'Tool call search'})

  await expect.element(toolCall).toBeVisible()
  await expect.element(toolCall.getByText('done')).toBeVisible()

  await toolCall.getByText('search', {exact: true}).click()
  await expect
    .element(toolCall.getByText(/"query": "Show me everything"/))
    .toBeVisible()
  await expect
    .element(toolCall.getByText(/Three canned results\./))
    .toBeVisible()

  const article = screen.getByRole('article', {name: 'Reply'}).element()
  const order = visibleOrder(article)
  const toolAt = order.findIndex(text => text.startsWith('search'))

  expect(order.slice(0, toolAt).join(' ')).toContain('Let me look somethin')
  expect(order.slice(toolAt + 1).join(' ')).toContain('Found it.')
})

it('lists the files a Reply changed as chips under its text, each with what happened to it and the size it was left at', async () => {
  const screen = await renderSaved({
    status: 'complete',
    content: [{type: 'text', text: 'All written down.'}],
    files: [
      {path: 'notes/plan.md', change: 'created', size: 1200},
      {path: 'src/app.ts', change: 'edited', size: 64},
      {path: 'old.txt', change: 'deleted', size: null},
    ],
  })

  const chips = screen.getByRole('group', {name: 'Files changed'})
  const created = chips.getByRole('group', {name: 'Created notes/plan.md'})
  const deleted = chips.getByRole('group', {name: 'Deleted old.txt'})

  await expect.element(created).toHaveTextContent('plan.mdCreated · 1.2 KiB')
  await expect
    .element(chips.getByRole('group', {name: 'Edited src/app.ts'}))
    .toHaveTextContent('app.tsEdited · 64 bytes')
  await expect.element(deleted).toHaveTextContent('old.txtDeleted')
  const article = screen.getByRole('article', {name: 'Reply'}).element()
  const order = visibleOrder(article)

  expect(order[0]).toBe('All written down.')
  expect(order[1]).toContain('plan.md')
})

function outside(id: string, toolName: string, file: string, isError: boolean) {
  return {
    type: 'tool-call' as const,
    toolCallId: id,
    toolName,
    args: JSON.stringify({file_path: file}),
    result: {content: '', isError},
    notVersionedPaths: [file],
  }
}

it('marks an edit outside the Tree’s files not versioned on its tool call and on a chip of its own, explains the mark on focus, and leaves a failed edit and a command unmarked', async () => {
  const screen = await renderSaved({
    status: 'complete',
    content: [
      outside('tool-1', 'Write', '/Users/sam/.zshrc', false),
      outside('tool-2', 'Edit', '/Users/sam/.profile', true),
      {
        type: 'tool-call',
        toolCallId: 'tool-3',
        toolName: 'Bash',
        args: '{"command":"echo hi > /Users/sam/.bashrc"}',
        result: {content: '', isError: false},
      },
    ],
    files: [{path: 'notes.txt', change: 'created', size: 5}],
  })

  const chips = screen.getByRole('group', {name: 'Files changed'})

  const chip = chips.getByRole('group', {
    name: 'Not versioned /Users/sam/.zshrc',
  })

  await expect
    .element(
      screen
        .getByRole('group', {name: 'Tool call Write'})
        .getByRole('button', {name: 'Not versioned'})
    )
    .toBeVisible()
  await expect.element(chip).toHaveTextContent('.zshrcNot versioned')
  expect(
    screen.getByRole('button', {name: 'Not versioned'}).elements()
  ).toHaveLength(2)
  expect(chips.getByRole('group').elements()).toHaveLength(2)

  const toolCall = screen
    .getByRole('group', {name: 'Tool call Write'})
    .getByRole('button', {name: /^Write/u})
    .element()

  if (!(toolCall instanceof HTMLElement)) throw new Error('No tool call')

  toolCall.focus()

  await userEvent.tab()

  await expect
    .element(
      screen.getByText(
        'Outside the Tree’s files: not saved with this Reply, and every Branch sees the change.'
      )
    )
    .toBeVisible()
})

it('shows the tool call as running until its result arrives', async () => {
  const screen = await replay(before('TOOL_RESULT'))

  await expect
    .element(
      screen
        .getByRole('group', {name: 'Tool call search'})
        .getByText('running…')
    )
    .toBeVisible()
})

it('shows a tool call with no result as cut off, not as an error, once its Reply has stopped or been interrupted', async () => {
  const content: Reply['content'] = [
    {
      type: 'tool-call',
      toolCallId: 'tool-1',
      toolName: 'Bash',
      args: '{"command":"sleep 600"}',
      result: null,
    },
    {
      type: 'tool-call',
      toolCallId: 'tool-2',
      toolName: 'Read',
      args: '{"file_path":"missing.txt"}',
      result: {content: 'No such file', isError: true},
    },
  ]

  onTestFinished(followColorScheme())

  const screen = await renderSaved(
    {status: 'stopped', content},
    {status: 'interrupted', content}
  )

  for (const nth of [0, 1]) {
    const cutOff = screen.getByRole('group', {name: 'Tool call Bash'}).nth(nth)
    const failed = screen.getByRole('group', {name: 'Tool call Read'}).nth(nth)

    await expect.element(cutOff.getByText('cut off')).toBeVisible()
    await expect.element(failed.getByText('failed')).toBeVisible()
    expect(colorOf(cutOff.getByText('Bash', {exact: true}))).not.toBe(
      colorOf(failed.getByText('Read', {exact: true}))
    )
  }
})

it('draws the Mermaid diagram once its bundle has loaded', async () => {
  const screen = await replay()
  const article = screen.getByRole('article').element()

  await expect
    .poll(() => article.querySelector('svg [class*="node"]')?.textContent, {
      timeout: 15_000,
    })
    .toContain('Prompt')
}, 20_000)

function imageLoads() {
  return sent.filter(command => command.type === 'image.load')
}

it('shows a remote image as a chip, and loads it through main on a click', async () => {
  const screen = await replay()
  const chip = screen.getByText('Image from example.com')

  await expect.element(chip).toBeVisible()
  expect(screen.getByRole('article').element().querySelector('img')).toBeNull()
  expect(imageLoads()).toEqual([])

  await screen.getByRole('button', {name: 'Load'}).click()

  expect(imageLoads()).toEqual([
    {type: 'image.load', url: 'https://example.com/fake-reply-path.png'},
  ])
  await expect
    .element(screen.getByRole('img', {name: "The Reply's path, as a picture"}))
    .toBeVisible()
})

it('says why an image could not load, and offers to try again', async () => {
  globalThis.window.uz = {
    ...main,
    send: (async (command: Command) =>
      command.type === 'image.load'
        ? {
            ok: false,
            error: {
              code: 'handler-failed',
              message: 'The image could not be loaded (404).',
            },
          }
        : main.send(command)) as Bridge['send'],
  }
  const screen = await replay()

  await screen.getByRole('button', {name: 'Load'}).click()

  await expect
    .element(screen.getByText('The image could not be loaded (404).'))
    .toBeVisible()
  await expect
    .element(screen.getByRole('button', {name: 'Try again'}))
    .toBeVisible()
})

it('shows the Provider’s icon and the name of the Model the Reply was written on', async () => {
  const screen = await renderSaved({status: 'complete', model: 'opus-4-7'})
  const article = screen.getByRole('article', {name: 'Reply'})

  await expect.element(article.getByRole('img', {name: 'Claude'})).toBeVisible()
  await expect.element(article.getByText('Opus', {exact: true})).toBeVisible()
})

it('offers no Retry on a Reply the app quit on: it goes on like a stopped one', async () => {
  const screen = await renderSaved({status: 'interrupted'})

  await expect
    .element(screen.getByText('Interrupted when the app quit'))
    .toBeVisible()
  expect(screen.getByRole('button', {name: 'Retry'}).query()).toBeNull()
})

it('says the user removed its Provider on a Reply the app stopped for that reason', async () => {
  const screen = await renderSaved({
    status: 'stopped',
    failure: {code: 'provider-removed', message: 'Removed'},
  })

  await expect
    .element(screen.getByText('Stopped: you removed Claude'))
    .toBeVisible()
})

const COMPACTED =
  'Compacted here. The AI remembers earlier Turns from a summary.'

it('marks a streaming Reply once its Compaction arrives, and keeps the mark when it finishes', async () => {
  const screen = await replay(before('TOOL_CALL_START'))
  const marker = screen.getByText(COMPACTED)

  await expect.element(screen.getByText('Writing…')).toBeVisible()
  expect(marker.query()).toBeNull()

  main.publish({
    treeId,
    replyId,
    type: 'CONTEXT_COMPACTED',
    sessionId: 'session-1',
    boundaryId: null,
  })

  await expect.element(marker).toBeVisible()

  stream(before('TOOL_CALL_START'), events.length)

  await expect.element(screen.getByText('Writing…')).not.toBeInTheDocument()
  await expect.element(marker).toBeVisible()
})

it('says a Reply re-read the whole conversation, and says nothing on another', async () => {
  const screen = await renderSaved({rebuilt: true}, {rebuilt: false})

  await expect
    .element(screen.getByText('Re-read the whole conversation to go on'))
    .toBeVisible()
  expect(
    screen.getByText('Re-read the whole conversation to go on').all()
  ).toHaveLength(1)
})

it('says a Reply whose Snapshot couldn’t be written has its files not saved, and says nothing on another', async () => {
  const screen = await renderSaved(
    {status: 'complete', filesNotSaved: true},
    {status: 'complete'}
  )

  await expect
    .element(screen.getByText('Files not saved for this Reply.'))
    .toBeVisible()
  expect(
    screen.getByText('Files not saved for this Reply.').all()
  ).toHaveLength(1)
})

it('shows Busy, retrying… while the latest retry is for a busy server, under the offline label, until the next content, keeping the text so far', async () => {
  const screen = await replay(before('TOOL_CALL_START'))
  const article = screen.getByRole('article', {name: 'Reply'})

  main.publish({treeId, replyId, type: 'RECONNECTING', busy: true})

  await expect.element(article.getByText('Busy, retrying…')).toBeVisible()
  expect(article.getByText('Writing…').query()).toBeNull()

  goOffline()

  await expect
    .element(article.getByText('Offline · waiting for the connection'))
    .toBeVisible()
  expect(article.getByText('Busy, retrying…').query()).toBeNull()

  goOnline()
  main.publish({treeId, replyId, type: 'RECONNECTING', busy: true})

  await expect.element(article.getByText('Busy, retrying…')).toBeVisible()

  main.publish({treeId, replyId, type: 'RECONNECTING', busy: false})

  await expect.element(article.getByText('Reconnecting…')).toBeVisible()
  expect(article.getByText('Busy, retrying…').query()).toBeNull()
  await expect
    .element(article.getByText(/Let me look something up/))
    .toBeVisible()

  main.publish({treeId, replyId, type: 'RECONNECTING', busy: true})
  stream(before('TOOL_CALL_START'), before('TOOL_CALL_START') + 1)

  await expect.element(article.getByText('Writing…')).toBeVisible()
  expect(article.getByText('Busy, retrying…').query()).toBeNull()
})

it('says a streaming Reply is offline while the OS says so, then Reconnecting… until the next content', async () => {
  const screen = await replay(before('TOOL_CALL_START'))
  const article = screen.getByRole('article', {name: 'Reply'})

  goOffline()

  await expect
    .element(article.getByText('Offline · waiting for the connection'))
    .toBeVisible()
  expect(article.getByText('Writing…').query()).toBeNull()

  goOnline()

  await expect.element(article.getByText('Reconnecting…')).toBeVisible()
  expect(article.getByText(/Offline/).query()).toBeNull()

  stream(before('TOOL_CALL_START'), before('TOOL_CALL_START') + 1)

  await expect.element(article.getByText('Writing…')).toBeVisible()
})

function agentCall(toolCallId: string) {
  return {
    type: 'tool-call',
    toolCallId,
    toolName: 'Agent',
    args: '{}',
    result: {content: 'Done', isError: false},
  } as const
}

function aSubagent(id: string, changes: Partial<Subagent> = {}): Subagent {
  return {
    id,
    parentId: null,
    toolCallId: null,
    task: null,
    model: null,
    status: 'complete',
    tokens: null,
    result: null,
    ...changes,
  }
}

function precedes(earlier: Locator, later: Locator) {
  return (
    earlier.element().compareDocumentPosition(later.element()) ===
    Node.DOCUMENT_POSITION_FOLLOWING
  )
}

it('shows a stored Reply’s Subagents in a collapsed block where the parent started them, a row each with its Model, status and tokens, its own Subagents under it', async () => {
  const screen = await renderSaved({
    status: 'complete',
    content: [
      {type: 'text', text: 'Splitting the work.'},
      agentCall('call-1'),
      {type: 'text', text: 'Back with results.'},
      agentCall('call-2'),
    ],
    subagents: [
      aSubagent('s1', {
        toolCallId: 'call-1',
        task: 'Find the bug',
        model: 'opus',
        tokens: 3400,
        result: 'Line 4 divides by zero.',
      }),
      aSubagent('s2', {toolCallId: 'call-2', status: 'stopped'}),
      aSubagent('s3', {parentId: 's1', status: 'failed'}),
    ],
  })

  const block = screen.getByRole('button', {name: 'Subagents'})

  await expect.element(block).toHaveAttribute('aria-expanded', 'false')
  expect(
    screen.getByRole('group', {name: 'Tool call Agent'}).query()
  ).toBeNull()
  expect(precedes(screen.getByText('Splitting the work.'), block)).toBe(true)
  expect(precedes(block, screen.getByText('Back with results.'))).toBe(true)

  await block.click()

  const found = screen.getByRole('button', {name: /^Find the bug/})

  await expect
    .element(found)
    .toHaveAccessibleName('Find the bug Opus done 3.4k tokens')
  await expect
    .element(screen.getByRole('button', {name: /^Subagent 2/}))
    .toHaveAccessibleName('Subagent 2 stopped')

  const nested = screen
    .getByRole('listitem')
    .filter({hasText: 'Find the bug'})
    .getByRole('button', {name: /^Subagent 3/})

  await expect.element(nested).toHaveAccessibleName('Subagent 3 failed')
  await expect
    .element(screen.getByText('Line 4 divides by zero.'))
    .not.toBeInTheDocument()

  await found.click()

  await expect.element(found).toHaveAttribute('aria-expanded', 'true')
  await expect
    .element(screen.getByText('Line 4 divides by zero.'))
    .toBeVisible()
  expect(screen.getByRole('button', {name: 'Show steps'}).query()).toBeNull()
})

it('shows the Subagents block after the content when no call in it started them', async () => {
  const screen = await renderSaved({
    status: 'complete',
    content: [{type: 'text', text: 'All done.'}],
    subagents: [aSubagent('s1')],
  })

  expect(
    precedes(
      screen.getByText('All done.'),
      screen.getByRole('button', {name: 'Subagents'})
    )
  ).toBe(true)
})

it('offers a Subagent’s tool calls and messages from this window’s stream under Show steps', async () => {
  const screen = await renderSaved({})
  const ids = {treeId, replyId}
  const own = {...ids, subagentId: 's1'}

  for (const event of [
    {...ids, type: 'RUN_STARTED'},
    {
      ...ids,
      type: 'TOOL_CALL_START',
      toolCallId: 'call-1',
      toolName: 'Agent',
    },
    {
      ...ids,
      type: 'SUBAGENT_STARTED',
      subagentId: 's1',
      toolCallId: 'call-1',
      task: 'Find the bug',
      model: null,
    },
    {...own, type: 'TEXT_DELTA', delta: 'Looking at the log.'},
    {...own, type: 'TOOL_CALL_START', toolCallId: 'tool-1', toolName: 'Bash'},
  ] satisfies AppEvent[]) {
    main.publish(event)
  }

  await screen.getByRole('button', {name: 'Subagents'}).click()

  const row = screen.getByRole('button', {name: 'Find the bug running'})

  await row.click()

  const steps = screen.getByRole('button', {name: 'Show steps'})

  await expect.element(steps).toHaveAttribute('aria-expanded', 'false')
  await steps.click()

  await expect.element(screen.getByText('Looking at the log.')).toBeVisible()
  await expect
    .element(screen.getByRole('group', {name: 'Tool call Bash'}))
    .toBeVisible()
})
