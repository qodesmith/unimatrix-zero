import type {
  Command,
  CommandOutcome,
  CommandType,
  ReportProblem,
} from '@uz/contract/commands'
import type {ReactNode} from 'react'

import {fakeBridge} from '#modules/test-main/main'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {beforeEach, expect, it, vi} from 'vitest'
import {render} from 'vitest-browser-react'
import {page} from 'vitest/browser'

import {useChatOpenForReports, useTreeOpenForReports} from '../open-tree'
import {ReportProblemButton} from './ReportProblemButton'
import {ReportSection} from './ReportSection'

const MINUTE_MS = 60_000

const NOW = Date.parse('2026-11-01T12:00:00.000Z')

beforeEach(() => {
  vi.useFakeTimers({toFake: ['Date']})
  vi.setSystemTime(NOW)
})

function minutesAgo(minutes: number) {
  return new Date(NOW - minutes * MINUTE_MS).toISOString()
}

const WINDOW_CRASH: ReportProblem = {
  at: minutesAgo(5),
  process: 'renderer',
  provider: null,
  fatal: true,
  errorClass: null,
  code: null,
  fingerprint: 'fp-0a1b2c3d',
  reported: null,
}

const REPLY_FAILED: ReportProblem = {
  at: minutesAgo(2),
  process: 'provider-host',
  provider: 'chatgpt',
  fatal: false,
  errorClass: null,
  code: 'connection-lost',
  fingerprint: 'fp-4e5f6a7b',
  reported: null,
}

const WINDOW_CRASH_REPORT = {kind: 'crash', process: 'renderer'} as const

type Outcomes = {[T in CommandType]?: CommandOutcome<T>[]}

function preview(command: Extract<Command, {type: 'reports.preview'}>) {
  return {
    ok: true,
    value: {
      text: `Report about ${command.problem}: ${command.description || 'no description'}`,
      reported: null,
    },
  } as const
}

async function openReport(opener: ReactNode, outcomes: Outcomes = {}) {
  const main = fakeBridge({
    answers: {
      'reports.problems': () =>
        outcomes['reports.problems']?.shift() ?? {
          ok: true,
          value: {problems: [WINDOW_CRASH, REPLY_FAILED]},
        },
      'reports.preview': command =>
        outcomes['reports.preview']?.shift() ?? preview(command),
      'reports.send': () =>
        outcomes['reports.send']?.shift() ?? {
          ok: true,
          value: {status: 'not-sent', reason: 'off'},
        },
      'reports.copy': () =>
        outcomes['reports.copy']?.shift() ?? {ok: true, value: {}},
    },
  })

  globalThis.window.uz = main

  await render(
    <QueryClientProvider client={new QueryClient()}>
      {opener}
    </QueryClientProvider>
  )

  await page.getByRole('button', {name: 'Report a problem…'}).click()

  return {
    ofType: <T extends CommandType>(type: T) =>
      main.sent.filter(
        (command): command is Extract<Command, {type: T}> =>
          command.type === type
      ),
  }
}

function dialog() {
  return page.getByRole('dialog', {name: 'Report a problem'})
}

function picker() {
  return dialog().getByRole('combobox', {name: 'What went wrong?'})
}

function description() {
  return dialog().getByRole('textbox', {name: /What happened\?/})
}

function button(name: string) {
  return dialog().getByRole('button', {name, exact: true})
}

function sendNotice() {
  return dialog().getByText('Nothing is sent until you press Send.')
}

function sentAs(link: string | null) {
  return {ok: true, value: {status: 'sent', issue: 57, link}} as const
}

it('opens on the problem it was asked about, lists the rest newest first, and sends the one picked with what the user wrote', async () => {
  const main = await openReport(
    <ReportProblemButton reportFor={WINDOW_CRASH_REPORT} />,
    {
      'reports.send': [
        sentAs('https://github.com/qodesmith/unimatrix-zero/issues/57'),
      ],
    }
  )

  await expect
    .element(
      picker().getByText('The window crashed · 5 minutes ago', {exact: true})
    )
    .toBeVisible()

  await picker().click()
  await expect
    .poll(() =>
      page
        .getByRole('option')
        .elements()
        .map(option => option.textContent)
    )
    .toEqual([
      'A Reply from ChatGPT failed · 2 minutes ago',
      'The window crashed · 5 minutes ago',
      'Something else',
    ])
  await page
    .getByRole('option', {name: 'A Reply from ChatGPT failed · 2 minutes ago'})
    .click()

  await expect.element(sendNotice()).toBeVisible()
  await description().fill('It froze')
  await button('Send').click()

  await expect
    .element(dialog().getByRole('link', {name: 'Sent as #57'}))
    .toHaveAttribute(
      'href',
      'https://github.com/qodesmith/unimatrix-zero/issues/57'
    )
  await expect.element(sendNotice()).not.toBeInTheDocument()
  expect(main.ofType('reports.send')).toEqual([
    {
      type: 'reports.send',
      problem: REPLY_FAILED.fingerprint,
      description: 'It froze',
      treeId: null,
      chatOpen: false,
    },
  ])
})

function OpenCanvas({treeId, chatOpen}: {treeId: string; chatOpen: boolean}) {
  useTreeOpenForReports(treeId)
  useChatOpenForReports(treeId, chatOpen)

  return null
}

it('tells main which Tree the canvas shows and whether chat mode is open, so the Report carries its shape', async () => {
  const treeId = crypto.randomUUID()

  const main = await openReport(
    <>
      <OpenCanvas treeId={treeId} chatOpen />
      <ReportProblemButton reportFor={WINDOW_CRASH_REPORT} />
    </>,
    {'reports.send': [sentAs(null)]}
  )

  await button('Send').click()

  await expect
    .element(dialog().getByRole('status'))
    .toHaveTextContent('Sent as #57.')
  expect(main.ofType('reports.send')).toEqual([
    expect.objectContaining({treeId, chatOpen: true}),
  ])
  expect(main.ofType('reports.preview').at(-1)).toMatchObject({
    treeId,
    chatOpen: true,
  })
})

it('opens on Something else from Settings, needs a description for it, says why Send is off, and shows main’s words when it refuses', async () => {
  const main = await openReport(<ReportSection />, {
    'reports.send': [
      {
        ok: false,
        error: {
          code: 'handler-failed',
          message:
            'The report couldn’t be made. Quit Unimatrix Zero, open it again, and try once more.',
        },
      },
      sentAs(null),
    ],
  })

  await expect
    .element(picker().getByText('Something else', {exact: true}))
    .toBeVisible()
  await expect.element(button('Send')).toBeDisabled()
  await expect
    .element(dialog().getByText('Write what went wrong to send this report.'))
    .toBeVisible()

  await description().fill('The sidebar is empty')
  await button('Send').click()
  await expect
    .element(dialog().getByRole('alert'))
    .toHaveTextContent(
      'The report couldn’t be made. Quit Unimatrix Zero, open it again, and try once more.'
    )

  await button('Send').click()
  await expect
    .element(dialog().getByRole('status'))
    .toHaveTextContent('Sent as #57.')
  await expect.element(dialog().getByRole('link')).not.toBeInTheDocument()
  expect(main.ofType('reports.send')).toEqual([
    {
      type: 'reports.send',
      problem: 'none',
      description: 'The sidebar is empty',
      treeId: null,
      chatOpen: false,
    },
    {
      type: 'reports.send',
      problem: 'none',
      description: 'The sidebar is empty',
      treeId: null,
      chatOpen: false,
    },
  ])
})

it('keeps a Report the relay refused, to copy, and offers no GitHub issue', async () => {
  const main = await openReport(
    <ReportProblemButton reportFor={WINDOW_CRASH_REPORT} />,
    {
      'reports.send': [
        {ok: true, value: {status: 'not-sent', reason: 'refused'}},
      ],
    }
  )

  await description().fill('Again')
  await button('Send').click()

  await expect
    .element(dialog().getByRole('alert'))
    .toHaveTextContent('Couldn’t send the report. Try again later.')
  await expect.element(button('Send')).not.toBeInTheDocument()
  await expect.element(sendNotice()).not.toBeInTheDocument()
  await expect.element(button('Open a GitHub issue')).not.toBeInTheDocument()

  await button('Copy').click()
  await expect
    .element(dialog().getByRole('status'))
    .toHaveTextContent('Copied.')
  expect(main.ofType('reports.copy')).toEqual([
    {
      type: 'reports.copy',
      problem: WINDOW_CRASH.fingerprint,
      description: 'Again',
      treeId: null,
      chatOpen: false,
    },
  ])
})

it('says a problem was reported before, with no Send, when main’s preview says so', async () => {
  await openReport(<ReportProblemButton reportFor={WINDOW_CRASH_REPORT} />, {
    'reports.preview': [{ok: true, value: {text: 'Report', reported: 99}}],
  })

  await expect
    .element(dialog().getByRole('status'))
    .toHaveTextContent('You’ve reported this before (#99).')
  await expect.element(button('Send')).not.toBeInTheDocument()
  await expect.element(sendNotice()).not.toBeInTheDocument()
})

it('shows the exact text main will send, and again once the description changes', async () => {
  const main = await openReport(
    <ReportProblemButton reportFor={WINDOW_CRASH_REPORT} />
  )

  await button('Show exact text').click()
  await expect
    .element(dialog().getByText('Report about fp-0a1b2c3d: no description'))
    .toBeVisible()

  await description().fill('It froze')
  await expect
    .element(dialog().getByText('Report about fp-0a1b2c3d: It froze'))
    .toBeVisible()
  expect(main.ofType('reports.preview').at(-1)).toEqual({
    type: 'reports.preview',
    problem: WINDOW_CRASH.fingerprint,
    description: 'It froze',
    treeId: null,
    chatOpen: false,
  })
})
