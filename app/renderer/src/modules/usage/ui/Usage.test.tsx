import type {Bridge} from '@uz/contract/bridge'
import type {Command} from '@uz/contract/commands'
import type {AppEvent} from '@uz/contract/events'
import type {
  ProviderId,
  ProviderStatus,
  Usage,
  UsageWindow,
} from '@uz/contract/providers'
import type {ReactNode} from 'react'

import {ConnectionsProvider} from '#modules/connections/main'
import {goOffline} from '#modules/test-online/main'
import {CAPABILITIES} from '#modules/test-providers/main'
import {DEFAULT_LAYOUT} from '@uz/contract/layout'
import {DEFAULT_SETTINGS} from '@uz/contract/settings'
import {PRESETS} from '@uz/contract/system-prompts'
import {BUILT_IN_THEMES} from '@uz/contract/theme'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {render} from 'vitest-browser-react'
import {page} from 'vitest/browser'

import {InputUsage} from './InputUsage'
import {ProviderUsage} from './ProviderUsage'
import {UsageSection} from './UsageSection'

const MINUTE = 60_000

/** Local times, so the words don't depend on the machine's time zone. */
const NOW = new Date(2026, 11, 15, 12, 0).getTime()
const AT_6_20PM = new Date(2026, 11, 15, 18, 20).toISOString()
const FRIDAY_6_20PM = new Date(2026, 11, 18, 18, 20).toISOString()

function minutesAgo(minutes: number) {
  return new Date(NOW - minutes * MINUTE).toISOString()
}

const fiveHour: UsageWindow = {
  id: 'five_hour',
  minutes: 300,
  model: null,
  usedPercent: 34,
  resetsAt: AT_6_20PM,
}

const weekly: UsageWindow = {
  id: 'seven_day',
  minutes: 10_080,
  model: null,
  usedPercent: 54,
  resetsAt: FRIDAY_6_20PM,
}

const fable: UsageWindow = {
  id: 'fable',
  minutes: 10_080,
  model: 'Fable',
  usedPercent: 100,
  resetsAt: FRIDAY_6_20PM,
}

function read(fields: Partial<Usage> = {}): Usage {
  return {
    windows: [fiveHour, weekly, fable],
    onCredits: false,
    readable: true,
    updatedAt: minutesAgo(4),
    ...fields,
  }
}

function status(
  provider: ProviderId,
  state: ProviderStatus['status'] = 'ready'
): ProviderStatus {
  const connected = state !== 'not-connected'

  return {
    provider,
    status: state,
    account: connected ? {email: 'sam@example.com', plan: 'Max'} : null,
    capabilities: connected ? CAPABILITIES[provider] : null,
    sandbox: null,
    signedOutBy: null,
    program: null,
  }
}

interface Setup {
  usage: Record<ProviderId, Usage | null>
  chatgpt?: ProviderStatus['status']
}

async function renderUsage(ui: ReactNode, {usage, chatgpt}: Setup) {
  const sent: Command[] = []
  const listeners: ((event: AppEvent) => void)[] = []
  const refreshes: ((refusal: string | null) => void)[] = []

  const bridge: Bridge = {
    send: (async (command: Command) => {
      sent.push(command)

      if (command.type !== 'usage.refresh') return {ok: true, value: {}}

      const {promise, resolve} = Promise.withResolvers<string | null>()
      refreshes.push(resolve)
      const refusal = await promise

      return refusal === null
        ? {ok: true, value: {}}
        : {ok: false, error: {code: 'handler-failed', message: refusal}}
    }) as Bridge['send'],
    subscribe: listener => {
      listeners.push(listener)
      listener({
        type: 'SNAPSHOT',
        app: {version: '0.0.0'},
        replies: [],
        approvals: [],
        adminAsks: [],
        providers: [
          status('claude'),
          status('chatgpt', chatgpt ?? 'not-connected'),
        ],
        models: {claude: [], chatgpt: []},
        usage,
        lastModel: null,
        signIn: null,
        settings: DEFAULT_SETTINGS,
        systemPrompts: {entries: [...PRESETS]},
        mcpServers: {entries: []},
        mcpServerStatus: [],
        missingPrograms: [],
        skills: {folders: [], plugins: []},
        layout: DEFAULT_LAYOUT,
        themes: BUILT_IN_THEMES,
        disk: {level: 'ok'},
        crash: null,
      })

      return () => undefined
    },
    registerDroppedFile: async () => ({ok: true, id: crypto.randomUUID()}),
  }

  globalThis.window.uz = bridge

  await render(<ConnectionsProvider>{ui}</ConnectionsProvider>)

  return {
    sent,
    finishRefresh: (refusal: string | null) => refreshes.shift()?.(refusal),
    tell: (event: AppEvent) => {
      for (const listener of listeners) listener(event)
    },
  }
}

function tooltipText() {
  return document.querySelector('[data-slot=tooltip-content]')?.textContent
}

function region(name: string) {
  return page.getByRole('region', {name})
}

beforeEach(() => {
  vi.useFakeTimers({toFake: ['Date']})
  vi.setSystemTime(NOW)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('the sidebar’s Usage section', () => {
  it('lists every window of each connected Provider by name, with how full it is, and its reset on hover', async () => {
    await renderUsage(<UsageSection />, {
      usage: {claude: read(), chatgpt: read()},
    })

    const claude = region('Claude')
    await expect.element(claude.getByText('Updated 4 min ago')).toBeVisible()
    await expect.element(claude.getByText('5-hour')).toBeVisible()
    await expect.element(claude.getByText('34%')).toBeVisible()
    await expect
      .element(claude.getByText('Weekly', {exact: true}))
      .toBeVisible()
    await expect.element(claude.getByText('54%')).toBeVisible()
    await expect.element(claude.getByText('Fable weekly')).toBeVisible()
    await expect.element(claude.getByText('Limit reached')).toBeVisible()
    await expect.element(region('ChatGPT')).not.toBeInTheDocument()

    await claude.getByText('5-hour').hover()
    await expect.poll(tooltipText).toBe('Resets 6:20pm')
    await claude.getByText('Weekly', {exact: true}).hover()
    await expect.poll(tooltipText).toBe('Resets Fri 6:20pm')
  })

  it('says when a Provider is back, in place of its freshness, while a limit on every Model holds', async () => {
    await renderUsage(<UsageSection />, {
      usage: {
        claude: read({windows: [{...fiveHour, usedPercent: 100}, weekly]}),
        chatgpt: null,
      },
    })

    await expect
      .element(region('Claude').getByText('Back at 6:20pm', {exact: true}))
      .toBeVisible()
    await expect
      .element(region('Claude').getByText('Updated 4 min ago'))
      .not.toBeInTheDocument()
  })

  it('says when a Provider reports no limits, and when it hasn’t been read yet', async () => {
    const main = await renderUsage(<UsageSection />, {
      usage: {claude: read({windows: []}), chatgpt: null},
      chatgpt: 'ready',
    })

    await expect
      .element(region('Claude').getByText('No limits reported'))
      .toBeVisible()
    await expect
      .element(region('ChatGPT').getByText('Not read yet'))
      .toBeVisible()
    await expect
      .element(
        region('ChatGPT').getByRole('button', {name: 'Refresh ChatGPT usage'})
      )
      .toBeVisible()

    main.tell({
      type: 'USAGE_UPDATED',
      provider: 'claude',
      usage: read({windows: [], readable: false}),
    })
    await expect
      .element(region('Claude').getByText('Fills in after your next Reply'))
      .toBeVisible()
    await expect
      .element(region('Claude').getByText('No limits reported'))
      .not.toBeInTheDocument()
  })

  it('refreshes on ⟳, held while it runs, and says so with main’s reason when it fails until a new figure comes', async () => {
    const main = await renderUsage(<UsageSection />, {
      usage: {claude: read(), chatgpt: null},
    })

    const refresh = page.getByRole('button', {name: 'Refresh Claude usage'})
    await refresh.click()
    expect(main.sent).toEqual([{type: 'usage.refresh', provider: 'claude'}])
    await expect.element(refresh).toBeDisabled()

    main.finishRefresh('Claude couldn’t be reached.')
    const failed = page.getByText('Couldn’t refresh · updated 4 min ago')
    await expect.element(failed).toBeVisible()
    await expect.element(refresh).toBeEnabled()
    await failed.hover()
    await expect.poll(tooltipText).toBe('Claude couldn’t be reached.')

    main.tell({
      type: 'USAGE_UPDATED',
      provider: 'claude',
      usage: read({updatedAt: new Date(NOW).toISOString()}),
    })
    await expect.element(page.getByText('Updated just now')).toBeVisible()
  })

  it('says it couldn’t refresh while offline', async () => {
    await renderUsage(<UsageSection />, {
      usage: {claude: read(), chatgpt: null},
    })

    goOffline()

    await expect
      .element(page.getByText('Couldn’t refresh · updated 4 min ago'))
      .toBeVisible()
  })

  it('offers no Refresh for a Provider read only from its Replies, saying so', async () => {
    await renderUsage(<UsageSection />, {
      usage: {claude: read({readable: false}), chatgpt: null},
    })

    await expect
      .element(page.getByText('From your last Reply, 4 min ago'))
      .toBeVisible()
    await expect
      .element(page.getByRole('button', {name: 'Refresh Claude usage'}))
      .not.toBeInTheDocument()
  })

  it('lists a signed-out Provider’s last figures with no Refresh until it signs in again', async () => {
    const main = await renderUsage(<UsageSection />, {
      usage: {claude: read(), chatgpt: read()},
      chatgpt: 'signed-out',
    })

    const chatgpt = region('ChatGPT')
    await expect.element(chatgpt.getByText('Updated 4 min ago')).toBeVisible()
    const refresh = chatgpt.getByRole('button', {name: 'Refresh ChatGPT usage'})
    await expect.element(refresh).not.toBeInTheDocument()

    main.tell({type: 'PROVIDER_STATUS', ...status('chatgpt')})
    await expect.element(refresh).toBeVisible()
  })

  it('says when Replies spend usage credits', async () => {
    await renderUsage(<UsageSection />, {
      usage: {claude: read({onCredits: true}), chatgpt: null},
    })

    await expect.element(page.getByText('On usage credits')).toBeVisible()
    await expect
      .element(page.getByText('Limit reached'))
      .not.toHaveClass('text-destructive')
  })
})

describe('the Input', () => {
  it('says a full window lets Replies through on usage credits', async () => {
    await renderUsage(
      <InputUsage
        picked={{provider: 'claude', model: 'claude-sonnet', name: 'Sonnet'}}
      />,
      {
        usage: {
          claude: read({
            windows: [{...fiveHour, usedPercent: 100}],
            onCredits: true,
          }),
          chatgpt: null,
        },
      }
    )

    const words = 'On usage credits · 5-hour limit reached · resets 6:20pm'
    await expect.element(page.getByRole('meter', {name: words})).toBeVisible()
    await expect.element(page.getByText(words)).toBeVisible()
  })
})

describe('Settings → Connections', () => {
  beforeEach(() => {
    vi.useFakeTimers({toFake: ['Date', 'setInterval', 'clearInterval']})
    vi.setSystemTime(NOW)
  })

  it('shows every window with its reset and a countdown that runs on', async () => {
    await renderUsage(<ProviderUsage provider="claude" />, {
      usage: {claude: read(), chatgpt: null},
    })

    const usage = region('Usage')
    await expect
      .element(usage.getByText('Resets 6:20pm · in 6 h 20 min'))
      .toBeVisible()
    await expect
      .element(usage.getByText('Resets Fri 6:20pm · in 3 days').first())
      .toBeVisible()
    await expect.element(usage.getByText('Updated 4 min ago')).toBeVisible()

    vi.advanceTimersByTime(30 * MINUTE)

    await expect
      .element(usage.getByText('Resets 6:20pm · in 5 h 50 min'))
      .toBeVisible()
  })
})
