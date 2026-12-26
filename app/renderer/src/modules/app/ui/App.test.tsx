/// <reference types="@vitest/browser-playwright" />
import type {FakeMain} from '../fake-main'
import type {Bridge} from '@uz/contract/bridge'
import type {Command, CommandOutcome} from '@uz/contract/commands'
import type {PermissionMode} from '@uz/contract/permissions'
import type {SearchMatch} from '@uz/contract/search'
import type {Tree} from '@uz/contract/trees'
import type {Prompt, Reply} from '@uz/contract/turns'
import type {ReactNode} from 'react'

import {ABOUT} from '#modules/connections/main'
import {CAPABILITIES} from '#modules/test-providers/main'
import {DEFAULT_LAYOUT} from '@uz/contract/layout'
import {NO_SEARCH_FILTERS} from '@uz/contract/search'
import {DEFAULT_SETTINGS} from '@uz/contract/settings'
import {MIB} from '@uz/contract/sizes'
import {toast} from 'sonner'
import {describe, expect, it, onTestFinished, vi} from 'vitest'
import {render} from 'vitest-browser-react'
import {cdp, page, userEvent} from 'vitest/browser'

import {account, fakeMain, receivedAt, savedTree} from '../fake-main'
import {App} from './App'

function FullHeight({children}: {children: ReactNode}) {
  return <div style={{height: '100vh'}}>{children}</div>
}

async function renderApp() {
  return render(<App />, {wrapper: FullHeight})
}

function firstReply(main: FakeMain) {
  const [reply] = main.replies

  if (!reply) throw new Error('No Reply was started')

  return {treeId: reply.treeId, replyId: reply.id}
}

function sentOf(main: FakeMain, type: Command['type']) {
  return main.sent.filter(command => command.type === type)
}

function sidebarNewTree() {
  return page.getByRole('complementary').getByRole('button', {name: 'New Tree'})
}

function viewport() {
  return (
    document.querySelector('.react-flow__viewport')?.getAttribute('style') ?? ''
  )
}

function zoomOf() {
  const scale = /scale\(([\d.]+)\)/.exec(viewport())?.[1]

  return scale === undefined ? Number.NaN : Number(scale)
}

async function emulateReducedMotion(value: 'reduce' | '') {
  await cdp().send('Emulation.setEmulatedMedia', {
    features: [{name: 'prefers-reduced-motion', value}],
  })
}

function watchTransitions() {
  const slots: (string | null)[] = []

  function record(event: TransitionEvent) {
    if (event.target instanceof Element) {
      slots.push(event.target.getAttribute('data-slot'))
    }
  }

  document.addEventListener('transitionrun', record)
  onTestFinished(() => document.removeEventListener('transitionrun', record))

  return slots
}

function settingsSheet() {
  return page.getByRole('dialog', {name: 'Settings'})
}

async function openSettings() {
  await page
    .getByRole('complementary')
    .getByRole('button', {name: 'Settings'})
    .click()
  await expect
    .element(settingsSheet().getByRole('heading', {name: 'Appearance'}))
    .toBeVisible()
}

async function openConnections() {
  await settingsSheet()
    .getByRole('navigation', {name: 'Settings sections'})
    .getByRole('button', {name: 'Connections'})
    .click()
}

function providerTab(name: string) {
  return settingsSheet().getByRole('tabpanel', {name})
}

async function startStreaming(main: FakeMain) {
  await sidebarNewTree().click()
  await page.getByRole('textbox', {name: 'Prompt'}).fill('Hello?')
  await userEvent.keyboard('{Enter}')

  const ids = firstReply(main)
  main.publish({...ids, type: 'TEXT_DELTA', delta: 'Hi '})
  await expect.element(page.getByText('Hi', {exact: true})).toBeVisible()

  return ids
}

it('opens Settings in a Sheet over the Tree, and closing it with the X shows the same Tree at the same pan and zoom', async () => {
  const tree = savedTree({title: 'Trip planning'})

  const prompt: Prompt = {
    id: crypto.randomUUID(),
    treeId: tree.id,
    parentReplyId: null,
    text: 'Where to?',
    attachments: [],
    userEdit: [],
    createdAt: receivedAt,
  }

  globalThis.window.uz = fakeMain({
    trees: [tree],
    prompts: [prompt],
    replies: [
      {
        id: crypto.randomUUID(),
        treeId: tree.id,
        promptId: prompt.id,
        provider: 'claude',
        model: 'fake',
        status: 'complete',
        content: [{type: 'text', text: 'Lisbon'}],
        contextSize: null,
        contextWindow: null,
        failure: null,
        compacted: false,
        rebuilt: false,
        subagents: [],
        systemPromptId: '019ab3c0-5e1f-7000-8000-000000000001',
        files: [],
        createdAt: receivedAt,
      },
    ],
  })
  await emulateReducedMotion('reduce')
  onTestFinished(async () => emulateReducedMotion(''))
  await renderApp()
  await page.getByRole('button', {name: 'Trip planning'}).click()
  await expect.element(page.getByText('Lisbon')).toBeVisible()
  await expect.poll(() => document.querySelector('.canvas-fitting')).toBeNull()

  const loaded = zoomOf()
  await page.getByRole('button', {name: 'Zoom in'}).click()
  await expect.poll(zoomOf).toBeGreaterThan(loaded * 1.1)
  const zoomedIn = viewport()

  await openSettings()
  await settingsSheet().getByRole('button', {name: 'Close'}).click()

  await expect.element(settingsSheet()).not.toBeInTheDocument()
  await expect
    .element(page.getByRole('heading', {name: 'Trip planning'}))
    .toBeVisible()
  expect(viewport()).toBe(zoomedIn)
})

it('opens and closes Settings without sliding or fading when the OS asks for reduced motion', async () => {
  await emulateReducedMotion('reduce')
  onTestFinished(async () => emulateReducedMotion(''))
  globalThis.window.uz = fakeMain()
  await renderApp()
  const moved = watchTransitions()

  await openSettings()
  await settingsSheet().getByRole('button', {name: 'Close'}).click()
  await expect.element(settingsSheet()).not.toBeInTheDocument()

  expect(
    moved.filter(slot => slot === 'sheet-content' || slot === 'sheet-overlay')
  ).toEqual([])
})

it('shows each Provider’s Compaction Settings in its own tab in the Connections section of Settings', async () => {
  globalThis.window.uz = fakeMain()
  await renderApp()

  await openSettings()
  await openConnections()

  await expect
    .element(
      providerTab('Claude').getByRole('group', {name: 'Claude Compaction'})
    )
    .toBeVisible()
  await expect
    .element(settingsSheet().getByRole('group', {name: 'ChatGPT Compaction'}))
    .not.toBeInTheDocument()

  await settingsSheet().getByRole('tab', {name: 'ChatGPT'}).click()

  await expect
    .element(
      providerTab('ChatGPT').getByRole('group', {name: 'ChatGPT Compaction'})
    )
    .toBeVisible()
})

it('closes only Settings on Esc over a streaming Reply and the slideout: the Reply is not stopped, and the slideout shows the text that came meanwhile', async () => {
  const main = fakeMain()
  globalThis.window.uz = main
  await renderApp()
  const ids = await startStreaming(main)
  await page.getByRole('button', {name: 'Open in Chat mode'}).first().click()
  const slideout = page.getByRole('dialog', {name: 'Chat'})
  await expect.element(slideout).toBeVisible()

  await openSettings()
  main.publish({...ids, type: 'TEXT_DELTA', delta: 'there'})
  await userEvent.keyboard('{Escape}')
  await expect.element(settingsSheet()).not.toBeInTheDocument()

  expect(slideout.element()).toHaveAttribute('data-open')
  await expect.element(slideout.getByText('Hi there')).toBeVisible()
  expect(main.sent.map(command => command.type)).not.toContain('reply.stop')
})

it('says, when a Reply finished without its Snapshot for want of the app’s git, that file history starts once the download finishes', async () => {
  const main = fakeMain()
  globalThis.window.uz = main
  await renderApp()
  await expect.element(sidebarNewTree()).toBeVisible()

  main.publish({type: 'SNAPSHOTS_WAITING'})

  await expect
    .element(
      page.getByText('File history starts once a download finishes', {
        exact: true,
      })
    )
    .toBeVisible()
})

it('says, when the app’s git failed to download, that file history couldn’t download in place of the slow-download toast, and downloads again on Try again', async () => {
  const main = fakeMain()
  globalThis.window.uz = main
  await renderApp()
  await expect.element(sidebarNewTree()).toBeVisible()
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
  onTestFinished(() => {
    vi.useRealTimers()
  })

  // Sonner shows a toast on a zero-delay timer; time stops there, so the slow toast never closes by itself.
  main.publish({type: 'SNAPSHOTS_WAITING'})
  vi.advanceTimersByTime(0)
  main.publish({type: 'SNAPSHOTS_DOWNLOAD_FAILED'})
  vi.advanceTimersByTime(0)

  await expect
    .element(page.getByText('File history couldn’t download', {exact: true}))
    .toBeVisible()
  expect(
    page
      .getByText('File history starts once a download finishes', {exact: true})
      .query()
  ).toBeNull()

  await page.getByRole('button', {name: 'Try again'}).click()

  expect(main.sent.map(command => command.type)).toContain(
    'snapshots.download-again'
  )
})

it('says, when the app’s git download was refused for a full disk, how much space it needs and to free some', async () => {
  const main = fakeMain()
  globalThis.window.uz = main
  await renderApp()
  await expect.element(sidebarNewTree()).toBeVisible()

  main.publish({
    type: 'SNAPSHOTS_DOWNLOAD_FAILED',
    noSpace: {bytes: 200 * MIB, free: 800 * MIB},
  })

  await expect
    .element(
      page.getByText(
        'Unimatrix Zero can’t keep your files as they stood at each Reply until it does. Downloading file history needs 1.2 GiB free, with 1 GiB to spare, and only 800 MiB is free. Free up space, then try again.',
        {exact: true}
      )
    )
    .toBeVisible()
})

it('takes down the failed-download toast once the app’s git downloads', async () => {
  const main = fakeMain()
  globalThis.window.uz = main
  await renderApp()
  await expect.element(sidebarNewTree()).toBeVisible()

  const failed = page.getByText('File history couldn’t download', {
    exact: true,
  })

  main.publish({type: 'SNAPSHOTS_DOWNLOAD_FAILED'})
  await expect.element(failed).toBeVisible()

  main.publish({type: 'SNAPSHOTS_DOWNLOADED'})

  await expect.element(failed).not.toBeInTheDocument()
})

it('says file history can’t work on a Linux too old for the app’s git, and names a newer one', async () => {
  const main = fakeMain()
  globalThis.window.uz = main
  await renderApp()
  await expect.element(sidebarNewTree()).toBeVisible()

  main.publish({type: 'SNAPSHOTS_NEED_NEWER_LINUX'})

  await expect
    .element(
      page.getByText('File history can’t work on this computer', {exact: true})
    )
    .toBeVisible()
  await expect.element(page.getByText(/newer version of Linux/)).toBeVisible()
})

function label(name: string) {
  return page.getByRole('combobox', {name: `Permission mode: ${name}`})
}

function menuMode(name: string) {
  return page.getByRole('option', {name, exact: true})
}

function changeGlobalMode(main: FakeMain, permissionMode: PermissionMode) {
  main.publish({
    type: 'SETTINGS_CHANGED',
    settings: {...DEFAULT_SETTINGS, permissionMode},
  })
}

async function openNewTree(main: FakeMain) {
  globalThis.window.uz = main
  await renderApp()
  await sidebarNewTree().click()
  await expect.element(label('Full access')).toBeVisible()

  const [tree] = main.trees

  if (!tree) throw new Error('No Tree was created')

  return tree.id
}

describe('the Permission mode label beside the Input', () => {
  it('shows the global mode while the Tree follows it, and opens a menu for this Tree with a check on “Use the global mode”', async () => {
    const main = fakeMain()
    await openNewTree(main)

    changeGlobalMode(main, 'supervised')
    await expect.element(label('Supervised')).toBeVisible()

    await label('Supervised').click()

    const menu = page.getByRole('listbox')
    await expect.element(menu).toBeVisible()
    expect(
      menu
        .getByRole('option')
        .elements()
        .map(item => item.textContent)
    ).toEqual([
      'Full access',
      'Auto',
      'Auto-accept edits',
      'Supervised',
      'Use the global mode (Supervised)',
    ])
    await expect
      .element(menuMode('Use the global mode (Supervised)'))
      .toHaveAttribute('aria-selected', 'true')
    await expect
      .element(menuMode('Supervised'))
      .not.toHaveAttribute('aria-selected', 'true')
    await expect
      .element(menu.getByText('Applies to this Tree from its next Reply.'))
      .toBeVisible()
  })

  it('gives the Tree its own mode when the global mode’s own value is picked, keeps it when the global mode changes, and follows the global mode again from “Use the global mode”', async () => {
    const main = fakeMain()
    const treeId = await openNewTree(main)

    await label('Full access').click()
    await menuMode('Full access').click()

    await expect.element(label('Full access · this Tree')).toBeVisible()
    expect(sentOf(main, 'tree.set-permission-mode')).toEqual([
      {type: 'tree.set-permission-mode', treeId, mode: 'full-access'},
    ])

    await label('Full access · this Tree').click()
    await expect
      .element(menuMode('Full access'))
      .toHaveAttribute('aria-selected', 'true')
    await userEvent.keyboard('{Escape}')

    changeGlobalMode(main, 'supervised')
    await expect.element(label('Full access · this Tree')).toBeVisible()

    await label('Full access · this Tree').click()
    await menuMode('Use the global mode (Supervised)').click()

    await expect.element(label('Supervised')).toBeVisible()
    expect(sentOf(main, 'tree.set-permission-mode')).toEqual([
      {type: 'tree.set-permission-mode', treeId, mode: 'full-access'},
      {type: 'tree.set-permission-mode', treeId, mode: null},
    ])
  })

  it('tells the user, when this Tree is given a mode that uses the Sandbox where it can’t run', async () => {
    const main = fakeMain({noSandbox: true})
    await openNewTree(main)

    await label('Full access').click()
    await menuMode('Supervised').click()

    const notice = page.getByRole('dialog', {
      name: 'Commands can reach more on this computer',
    })

    await expect
      .element(notice)
      .toHaveAccessibleDescription(
        'On this computer, Claude’s commands aren’t kept to the Tree’s files and off the internet. Under Supervised, you’re still asked before a command runs, unless it only reads.'
      )
    await notice.getByRole('button', {name: 'Got it'}).click()
    await expect.element(notice).not.toBeInTheDocument()
  })

  it('tells nothing of the Sandbox, and saves nothing as told, when main refuses this Tree’s mode', async () => {
    const main = fakeMain({noSandbox: true})
    await openNewTree(main)
    globalThis.window.uz = {
      ...main,
      send: (async (command: Command) =>
        command.type === 'tree.set-permission-mode'
          ? {
              ok: false,
              error: {code: 'handler-failed', message: 'The Tree is gone.'},
            }
          : main.send(command)) as Bridge['send'],
    }

    await label('Full access').click()
    await menuMode('Supervised').click()
    await expect
      .element(page.getByText('The Tree is gone.', {exact: true}))
      .toBeVisible()

    await expect
      .element(
        page.getByRole('dialog', {
          name: 'Commands can reach more on this computer',
        })
      )
      .not.toBeInTheDocument()
    expect(sentOf(main, 'layout.update')).toEqual([])
  })

  it('shows a toast for each refusal, even when two in a row say the same', async () => {
    const main = fakeMain()
    await openNewTree(main)
    globalThis.window.uz = {
      ...main,
      send: (async (command: Command) =>
        command.type === 'tree.set-permission-mode'
          ? {
              ok: false,
              error: {code: 'handler-failed', message: 'The disk is full.'},
            }
          : main.send(command)) as Bridge['send'],
    }
    const refused = page.getByText('The disk is full.', {exact: true})

    await label('Full access').click()
    await menuMode('Supervised').click()
    await expect.element(refused).toBeVisible()

    toast.dismiss()
    await expect.element(refused).not.toBeInTheDocument()

    await label('Full access').click()
    await menuMode('Auto').click()
    await expect.element(refused).toBeVisible()
  })
})

it('continues the Thread from its last Reply once that Reply has finished', async () => {
  const main = fakeMain()
  globalThis.window.uz = main
  await renderApp()
  await sidebarNewTree().click()
  await page.getByRole('textbox', {name: 'Prompt'}).fill('Hello?')
  await userEvent.keyboard('{Enter}')

  const first = firstReply(main)
  main.publish({...first, type: 'TEXT_DELTA', delta: 'Hi there'})
  await expect.element(page.getByText('Hi there')).toBeVisible()
  await expect.element(page.getByText('Writing…')).toBeVisible()

  const input = page.getByRole('textbox', {name: 'Prompt'})
  const send = page.getByRole('button', {name: 'Send'})
  await expect.element(input).toHaveFocus()
  await input.fill('And then?')
  await userEvent.keyboard('{Enter}')
  await expect.element(send).toBeDisabled()
  expect(main.sent.filter(command => command.type === 'prompt.send')).toEqual([
    expect.objectContaining({text: 'Hello?'}),
  ])

  main.publish({...first, type: 'RUN_FINISHED', status: 'complete'})
  const [saved] = main.replies

  if (!saved) throw new Error('No Reply was started')

  main.replies[0] = {
    ...saved,
    status: 'complete',
    content: [{type: 'text', text: 'Hi there'}],
  }
  await expect.element(send).toBeEnabled()
  await expect.element(page.getByText('Writing…')).not.toBeInTheDocument()
  await expect.element(input).toHaveValue('And then?')
  await userEvent.keyboard('{Enter}')

  await expect.element(page.getByText('And then?')).toBeVisible()
  expect(main.sent.filter(command => command.type === 'prompt.send')).toEqual([
    expect.objectContaining({parentReplyId: null, text: 'Hello?'}),
    expect.objectContaining({parentReplyId: first.replyId, text: 'And then?'}),
  ])

  const [, second] = main.replies

  if (!second) throw new Error('No second Reply was started')

  main.publish({
    treeId: second.treeId,
    replyId: second.id,
    type: 'TEXT_DELTA',
    delta: 'Then the end.',
  })
  await expect.element(page.getByText('Then the end.')).toBeVisible()
  await expect.element(page.getByText('Hi there')).toBeVisible()
})

it('shows a streaming Reply where it was after a reload, and keeps going', async () => {
  const tree = savedTree({title: 'Mid-stream'})

  const prompt: Prompt = {
    id: crypto.randomUUID(),
    treeId: tree.id,
    parentReplyId: null,
    text: 'Tell me',
    attachments: [],
    userEdit: [],
    createdAt: receivedAt,
  }

  const reply: Reply = {
    id: crypto.randomUUID(),
    treeId: tree.id,
    promptId: prompt.id,
    provider: 'claude',
    model: 'fake',
    status: 'streaming',
    content: [{type: 'text', text: 'Once'}],
    contextSize: null,
    contextWindow: null,
    failure: null,
    compacted: false,
    rebuilt: false,
    subagents: [],
    systemPromptId: '019ab3c0-5e1f-7000-8000-000000000001',
    files: [],
    createdAt: receivedAt,
  }

  const ids = {treeId: tree.id, replyId: reply.id}

  const main = fakeMain({
    trees: [tree],
    prompts: [prompt],
    replies: [reply],
    streaming: [
      {
        ...ids,
        status: 'streaming',
        content: [{type: 'text', text: 'Once upon a'}],
        contextSize: null,
        contextWindow: null,
        failure: null,
        compacted: false,
        rebuilt: false,
        subagents: [],
      },
    ],
  })

  globalThis.window.uz = main
  await renderApp()

  await page.getByRole('button', {name: 'Mid-stream'}).click()
  await expect.element(page.getByText('Once upon a')).toBeVisible()

  main.publish({...ids, type: 'TEXT_DELTA', delta: ' time'})
  await expect.element(page.getByText('Once upon a time')).toBeVisible()
})

function claudeCard() {
  return page.getByRole('region', {name: 'Claude'})
}

function chatgptCard() {
  return page.getByRole('region', {name: 'ChatGPT'})
}

function sidebarRight() {
  return page
    .getByRole('complementary')
    .first()
    .element()
    .getBoundingClientRect().right
}

function canvasWidth() {
  return (
    document
      .querySelector('[data-slot="sidebar-inset"]')
      ?.getBoundingClientRect().width ?? 0
  )
}

function layoutUpdates(main: FakeMain) {
  return main.sent.filter(command => command.type === 'layout.update')
}

function watchCanvasWidths() {
  const widths: number[] = []

  const resized = new ResizeObserver(entries => {
    for (const entry of entries) widths.push(entry.contentRect.width)
  })

  const added = new MutationObserver(() => {
    const canvas = document.querySelector('[data-slot="sidebar-inset"]')

    if (canvas) {
      resized.observe(canvas)
      added.disconnect()
    }
  })

  added.observe(document.body, {subtree: true, childList: true})
  onTestFinished(() => {
    added.disconnect()
    resized.disconnect()
  })

  return widths
}

describe('collapsing the sidebar', () => {
  it('closes from the trigger and opens again with ⌘B, saving each, while the canvas takes the freed width', async () => {
    const main = fakeMain()
    globalThis.window.uz = main
    await renderApp()
    await expect.poll(sidebarRight).toBeGreaterThan(0)
    const besideSidebar = canvasWidth()
    const moved = watchTransitions()

    await page.getByRole('button', {name: 'Toggle Sidebar'}).click()

    await expect.poll(sidebarRight).toBeLessThanOrEqual(0)
    await expect.poll(canvasWidth).toBe(globalThis.innerWidth)
    expect(besideSidebar).toBeLessThan(globalThis.innerWidth)

    await userEvent.keyboard('{Meta>}b{/Meta}')

    await expect.poll(sidebarRight).toBeGreaterThan(0)
    await expect.poll(canvasWidth).toBe(besideSidebar)
    expect(moved).toContain('resizable-panel')
    expect(layoutUpdates(main)).toEqual([
      {type: 'layout.update', changes: {sidebarOpen: false}},
      {type: 'layout.update', changes: {sidebarOpen: true}},
    ])
  })

  it('closes and opens again without sliding when the OS asks for reduced motion', async () => {
    await emulateReducedMotion('reduce')
    onTestFinished(async () => emulateReducedMotion(''))
    globalThis.window.uz = fakeMain()
    await renderApp()
    await expect.poll(sidebarRight).toBeGreaterThan(0)
    const moved = watchTransitions()

    await page.getByRole('button', {name: 'Toggle Sidebar'}).click()
    await expect.poll(sidebarRight).toBeLessThanOrEqual(0)
    await userEvent.keyboard('{Meta>}b{/Meta}')
    await expect.poll(sidebarRight).toBeGreaterThan(0)

    expect(moved.filter(slot => slot === 'resizable-panel')).toEqual([])
  })

  it('closes from the trigger beside an open Tree’s title', async () => {
    const main = fakeMain({
      trees: [savedTree({title: 'Draft'})],
    })

    globalThis.window.uz = main
    await renderApp()
    await page.getByRole('button', {name: 'Draft'}).click()

    const title = page.getByRole('heading', {name: 'Draft'})
    await expect.element(title).toBeVisible()
    const header = title.element().parentElement

    if (!header) throw new Error('The Tree’s title has no header')

    await page
      .elementLocator(header)
      .getByRole('button', {name: 'Toggle Sidebar'})
      .click()

    await expect.poll(sidebarRight).toBeLessThanOrEqual(0)
    expect(layoutUpdates(main)).toEqual([
      {type: 'layout.update', changes: {sidebarOpen: false}},
    ])
  })

  it('starts closed when main saved it closed, without showing it open first, then follows main', async () => {
    const widths = watchCanvasWidths()
    const main = fakeMain({layout: {sidebarOpen: false}})
    globalThis.window.uz = main
    await renderApp()

    await expect
      .element(page.getByRole('main').getByText('Start a new Tree'))
      .toBeVisible()
    await expect.poll(sidebarRight).toBeLessThanOrEqual(0)
    await expect.poll(canvasWidth).toBe(globalThis.innerWidth)
    await expect.poll(() => widths.length).toBeGreaterThan(0)
    expect(widths.filter(width => width !== globalThis.innerWidth)).toEqual([])

    main.publish({
      type: 'LAYOUT_CHANGED',
      layout: {...DEFAULT_LAYOUT, sidebarOpen: true},
    })
    await expect.poll(sidebarRight).toBeGreaterThan(0)
  })

  it('keeps a closed sidebar’s Trees out of the keyboard’s reach, and lets them back once it opens', async () => {
    const main = fakeMain({
      trees: [savedTree({title: 'Draft'})],
      layout: {sidebarOpen: false},
    })

    globalThis.window.uz = main
    await renderApp()
    await expect.poll(sidebarRight).toBeLessThanOrEqual(0)

    const row = page
      .getByRole('button', {name: 'Draft', includeHidden: true})
      .element()

    if (!(row instanceof HTMLElement)) throw new Error('No Tree row')

    row.focus()
    expect(document.activeElement).not.toBe(row)

    main.publish({
      type: 'LAYOUT_CHANGED',
      layout: {...DEFAULT_LAYOUT, sidebarOpen: true},
    })
    await expect.poll(sidebarRight).toBeGreaterThan(0)
    row.focus()
    expect(document.activeElement).toBe(row)
  })
})

function noTreeOpen() {
  return page.getByRole('main')
}

function heldTreeList(main: FakeMain) {
  const list = Promise.withResolvers<CommandOutcome<'tree.list'>>()

  globalThis.window.uz = {
    ...main,
    send: (async (command: Command) =>
      command.type === 'tree.list'
        ? list.promise
        : main.send(command)) as Bridge['send'],
  }

  return list
}

async function expectNoWordAboutTrees() {
  await expect
    .element(
      page.getByRole('main').getByRole('button', {name: 'Toggle Sidebar'})
    )
    .toBeVisible()

  expect(page.getByText('Start a new Tree').elements()).toEqual([])
  expect(page.getByText('No Tree open').elements()).toEqual([])
}

describe('with no Tree open', () => {
  const draft = savedTree({title: 'Draft'})

  it('says no Tree is open when there are Trees, and starts a new one from the main area', async () => {
    const main = fakeMain({trees: [draft]})
    globalThis.window.uz = main
    await renderApp()

    await expect
      .element(
        noTreeOpen().getByText(
          'Pick a Tree from the sidebar, or start a new one.'
        )
      )
      .toBeVisible()
    await expect.element(noTreeOpen().getByText('No Tree open')).toBeVisible()
    await noTreeOpen().getByRole('button', {name: 'New Tree'}).click()

    await expect
      .element(page.getByRole('heading', {name: 'Untitled Tree'}))
      .toBeVisible()
    expect(main.sent).toContainEqual({type: 'tree.create'})
  })

  it('shows a Band with no Tree open, so a reloaded window says it crashed', async () => {
    const main = fakeMain({trees: [draft]})
    globalThis.window.uz = main
    await renderApp()
    await expect.element(noTreeOpen().getByText('No Tree open')).toBeVisible()

    main.publish({type: 'CRASH_CHANGED', crash: {process: 'renderer'}})

    await expect
      .element(page.getByRole('status'))
      .toHaveTextContent(
        'The window stopped unexpectedly and was reloaded. Your Trees are safe.'
      )
  })

  it('offers Show Trees only while the sidebar is closed, and it opens the sidebar and saves it open', async () => {
    const main = fakeMain({trees: [draft], layout: {sidebarOpen: false}})
    globalThis.window.uz = main
    await renderApp()
    await expect.poll(sidebarRight).toBeLessThanOrEqual(0)

    await noTreeOpen().getByRole('button', {name: 'Show Trees'}).click()

    await expect.poll(sidebarRight).toBeGreaterThan(0)
    expect(main.sent).toContainEqual({
      type: 'layout.update',
      changes: {sidebarOpen: true},
    })
    await expect
      .element(noTreeOpen().getByRole('button', {name: 'Show Trees'}))
      .not.toBeInTheDocument()
  })

  it('says nothing about Trees until main lists them, then says no Tree is open', async () => {
    const list = heldTreeList(fakeMain())
    await renderApp()

    await expectNoWordAboutTrees()

    list.resolve({ok: true, value: {trees: [draft], collections: []}})
    await expect.element(noTreeOpen().getByText('No Tree open')).toBeVisible()
  })

  it('says nothing about Trees when main cannot list them, and still starts a new one from the sidebar', async () => {
    const list = heldTreeList(fakeMain())
    await renderApp()

    list.resolve({
      ok: false,
      error: {code: 'handler-failed', message: 'The disk is full.'},
    })
    await expect.element(page.getByText('The disk is full.')).toBeVisible()
    await expectNoWordAboutTrees()

    await sidebarNewTree().click()
    await expect
      .element(page.getByRole('heading', {name: 'Untitled Tree'}))
      .toBeVisible()
  })
})

describe('connecting a Provider', () => {
  const url = 'https://claude.com/cai/oauth/authorize?code=true&state=s'

  it('starts on the Connections screen until a Provider is connected', async () => {
    globalThis.window.uz = fakeMain({firstLaunch: true})
    await renderApp()

    await expect
      .element(
        page.getByRole('heading', {name: 'Connect the AI you already pay for'})
      )
      .toBeVisible()
    await expect
      .element(
        page.getByText(`${ABOUT.claude.plans} · by ${ABOUT.claude.company}`)
      )
      .toBeVisible()
    await expect
      .element(
        page.getByText(`${ABOUT.chatgpt.plans} · by ${ABOUT.chatgpt.company}`)
      )
      .toBeVisible()
    await expect
      .element(page.getByRole('button', {name: 'Start chatting →'}))
      .toBeDisabled()
    await expect
      .element(page.getByRole('region', {name: 'Trees'}))
      .not.toBeInTheDocument()
    await expect
      .element(page.getByRole('group', {name: /Compaction/}))
      .not.toBeInTheDocument()
  })

  it('walks Claude’s card through every step, then starts chatting', async () => {
    const main = fakeMain({firstLaunch: true})
    globalThis.window.uz = main
    await renderApp()

    await page.getByRole('button', {name: 'Connect Claude'}).click()
    expect(main.sent.at(-1)).toEqual({
      type: 'provider.connect',
      provider: 'claude',
    })

    main.publish({
      type: 'SIGN_IN_STEP',
      provider: 'claude',
      step: 'get-ready',
      progress: {
        receivedBytes: 24 * 1024 * 1024,
        totalBytes: 100 * 1024 * 1024,
      },
    })
    await expect
      .element(
        claudeCard().getByText('Getting Claude ready… 24 MiB of 100 MiB')
      )
      .toBeVisible()
    await expect
      .element(page.getByRole('button', {name: 'Connect ChatGPT'}))
      .toBeDisabled()
    await expect
      .element(page.getByText('You can connect ChatGPT once Claude is done.'))
      .toBeVisible()

    main.publish({
      type: 'SIGN_IN_STEP',
      provider: 'claude',
      step: 'sign-in-page',
      url,
    })
    await expect
      .element(
        claudeCard().getByText(
          'Claude’s page may say “Claude Code”. That’s normal.'
        )
      )
      .toBeVisible()
    await claudeCard()
      .getByRole('button', {name: 'Don’t see the page? Open it again'})
      .click()
    expect(main.sent.at(-1)).toEqual({
      type: 'sign-in.open-page',
      provider: 'claude',
    })

    main.publish({
      type: 'SIGN_IN_STEP',
      provider: 'claude',
      step: 'paste-code',
      url,
    })
    await claudeCard().getByRole('textbox', {name: 'Code'}).fill('typo')
    await claudeCard()
      .getByRole('button', {name: 'Connect', exact: true})
      .click()
    expect(main.sent.at(-1)).toEqual({
      type: 'sign-in.code',
      provider: 'claude',
      code: 'typo',
    })

    main.publish({
      type: 'SIGN_IN_STEP',
      provider: 'claude',
      step: 'paste-code',
      url,
      wrongCode: true,
    })
    await expect
      .element(
        claudeCard().getByText(
          'That code didn’t work. Copy it again from Claude’s page.'
        )
      )
      .toBeVisible()

    main.publish({type: 'SIGN_IN_STEP', provider: 'claude', step: 'check-plan'})
    await expect
      .element(claudeCard().getByText('Checking your plan…'))
      .toBeVisible()

    main.publish({
      type: 'SIGN_IN_FINISHED',
      provider: 'claude',
      outcome: 'connected',
      account,
    })
    main.publish({
      type: 'PROVIDER_STATUS',
      provider: 'claude',
      status: 'ready',
      account,
      capabilities: CAPABILITIES.claude,
      sandbox: null,
      signedOutBy: null,
      program: null,
    })
    await expect.element(claudeCard().getByText('Connected')).toBeVisible()
    await expect
      .element(claudeCard().getByText('sam@example.com'))
      .toBeVisible()
    await expect.element(claudeCard().getByText('Claude Max')).toBeVisible()

    await page.getByRole('button', {name: 'Start chatting →'}).click()
    await expect
      .element(page.getByRole('textbox', {name: 'Prompt'}))
      .toBeVisible()
    expect(main.sent.map(command => command.type)).toContain('tree.create')
  })

  it('creates one Tree however often Start chatting is clicked while main creates it', async () => {
    const main = fakeMain({firstLaunch: true})
    const created = Promise.withResolvers<undefined>()
    let asked = 0

    globalThis.window.uz = {
      ...main,
      send: (async (command: Command) => {
        if (command.type === 'tree.create') {
          asked += 1
          await created.promise
        }

        return main.send(command)
      }) as Bridge['send'],
    }
    await renderApp()

    main.publish({
      type: 'PROVIDER_STATUS',
      provider: 'claude',
      status: 'ready',
      account,
      capabilities: CAPABILITIES.claude,
      sandbox: null,
      signedOutBy: null,
      program: null,
    })

    const start = page.getByRole('button', {name: 'Start chatting →'})

    await start.click()
    await expect.poll(() => asked).toBe(1)
    await start.click()

    created.resolve(undefined)
    await expect
      .element(page.getByRole('textbox', {name: 'Prompt'}))
      .toBeVisible()
    expect(asked).toBe(1)
  })

  it('waits for the new page after Claude refuses a code', async () => {
    const main = fakeMain({firstLaunch: true})
    globalThis.window.uz = main
    await renderApp()

    await page.getByRole('button', {name: 'Connect Claude'}).click()
    main.publish({
      type: 'SIGN_IN_STEP',
      provider: 'claude',
      step: 'paste-code',
      wrongCode: true,
    })
    await claudeCard().getByRole('textbox', {name: 'Code'}).fill('another')

    await expect
      .element(claudeCard().getByRole('button', {name: 'Connect', exact: true}))
      .toBeDisabled()
    await expect
      .element(
        claudeCard().getByRole('button', {
          name: 'Don’t see the page? Open it again',
        })
      )
      .not.toBeInTheDocument()

    main.publish({
      type: 'SIGN_IN_STEP',
      provider: 'claude',
      step: 'paste-code',
      url,
      wrongCode: true,
    })
    await expect
      .element(claudeCard().getByRole('button', {name: 'Connect', exact: true}))
      .toBeEnabled()
  })

  it('cancels connecting from the card', async () => {
    const main = fakeMain({firstLaunch: true})
    globalThis.window.uz = main
    await renderApp()

    await page.getByRole('button', {name: 'Connect Claude'}).click()
    main.publish({type: 'SIGN_IN_STEP', provider: 'claude', step: 'get-ready'})
    await claudeCard().getByRole('button', {name: 'Cancel'}).click()

    expect(main.sent.at(-1)).toEqual({
      type: 'sign-in.cancel',
      provider: 'claude',
    })
  })

  it('shows each failure in plain words with one action', async () => {
    const main = fakeMain({firstLaunch: true})
    globalThis.window.uz = main
    await renderApp()

    const failures = [
      {
        reason: 'download-failed',
        line: 'Couldn’t get Claude ready. Check your internet connection and try again.',
        action: 'Try again',
      },
      {
        reason: 'no-answer',
        line: 'Sign-in didn’t finish on Claude’s page. Try again.',
        action: 'Try again',
      },
      {
        reason: 'plan-refused',
        line: 'Unimatrix Zero needs Claude Pro or Max.',
        action: 'Use a different account',
      },
      {
        reason: 'no-space',
        message:
          'Downloading Claude needs 1.2 GiB free, with 1 GiB to spare, and only 800 MiB is free. Free up space, then try again.',
        line: 'Downloading Claude needs 1.2 GiB free, with 1 GiB to spare, and only 800 MiB is free. Free up space, then try again.',
        action: 'Try again',
      },
    ] as const

    for (const failure of failures) {
      const {reason, line, action} = failure
      const message = 'message' in failure ? failure.message : 'from the host'
      main.publish({
        type: 'SIGN_IN_STEP',
        provider: 'claude',
        step: 'check-plan',
      })
      main.publish({
        type: 'SIGN_IN_FINISHED',
        provider: 'claude',
        outcome: 'failed',
        failure: {reason, message},
      })

      await expect
        .element(claudeCard().getByRole('alert'))
        .toHaveTextContent(line)
      main.sent.length = 0
      await claudeCard().getByRole('button', {name: action}).click()
      expect(main.sent).toEqual([
        {type: 'provider.connect', provider: 'claude'},
      ])
    }
  })

  it('says why Codex refused a ChatGPT account, with a different account to try', async () => {
    const main = fakeMain({firstLaunch: true})
    globalThis.window.uz = main
    await renderApp()

    main.publish({
      type: 'SIGN_IN_STEP',
      provider: 'chatgpt',
      step: 'sign-in-page',
      url: 'https://auth.openai.com/oauth/authorize',
    })
    main.publish({
      type: 'SIGN_IN_FINISHED',
      provider: 'chatgpt',
      outcome: 'failed',
      failure: {
        reason: 'plan-refused',
        message: 'Codex is not enabled for your workspace.',
      },
    })

    await expect
      .element(chatgptCard().getByRole('alert'))
      .toHaveTextContent(
        'Codex isn’t turned on for this ChatGPT workspace. Ask its admin, or use a different account.'
      )
    await expect
      .element(
        chatgptCard().getByRole('button', {name: 'Use a different account'})
      )
      .toBeVisible()
  })

  it('shows why main refused to connect', async () => {
    const main = fakeMain({firstLaunch: true})
    globalThis.window.uz = {
      ...main,
      send: (async (command: Command) =>
        command.type === 'provider.connect'
          ? {
              ok: false,
              error: {
                code: 'handler-failed',
                message: 'ChatGPT can’t be connected in this version yet.',
              },
            }
          : main.send(command)) as Bridge['send'],
    }
    await renderApp()

    await page.getByRole('button', {name: 'Connect ChatGPT'}).click()

    await expect
      .element(page.getByRole('region', {name: 'ChatGPT'}).getByRole('alert'))
      .toHaveTextContent('ChatGPT can’t be connected in this version yet.')
  })

  it('shows each Provider’s account in its own tab under Settings, without the cards, and connects from there', async () => {
    const main = fakeMain()
    globalThis.window.uz = main
    await renderApp()

    await openSettings()
    await openConnections()

    await expect
      .element(providerTab('Claude').getByText('sam@example.com · Claude Max'))
      .toBeVisible()
    await expect
      .element(settingsSheet().getByRole('region', {name: 'Claude'}))
      .not.toBeInTheDocument()

    await settingsSheet().getByRole('tab', {name: 'ChatGPT'}).click()
    await providerTab('ChatGPT')
      .getByRole('button', {name: 'Connect ChatGPT'})
      .click()

    await expect
      .poll(() => main.sent)
      .toContainEqual({type: 'provider.connect', provider: 'chatgpt'})
  })
})

function searchExchange(
  tree: ReturnType<typeof savedTree>,
  parentReplyId: string | null,
  text: string,
  replyText: string
) {
  const prompt: Prompt = {
    id: crypto.randomUUID(),
    treeId: tree.id,
    parentReplyId,
    text,
    attachments: [],
    userEdit: [],
    createdAt: receivedAt,
  }

  const reply: Reply = {
    id: crypto.randomUUID(),
    treeId: tree.id,
    promptId: prompt.id,
    provider: 'claude',
    model: 'fake',
    status: 'complete',
    content: [{type: 'text', text: replyText}],
    contextSize: null,
    contextWindow: null,
    failure: null,
    compacted: false,
    rebuilt: false,
    subagents: [],
    systemPromptId: '019ab3c0-5e1f-7000-8000-000000000001',
    files: [],
    createdAt: receivedAt,
  }

  return {prompt, reply}
}

function replyMatch(
  {prompt, reply}: ReturnType<typeof searchExchange>,
  before: string
): SearchMatch {
  return {
    promptId: prompt.id,
    replyId: reply.id,
    provider: 'claude',
    model: 'fake',
    snippet: [
      {text: before, marked: false},
      {text: 'Lisbon', marked: true},
    ],
    inAttachmentName: false,
  }
}

function palette() {
  return page.getByRole('dialog', {name: 'Search all Trees'})
}

function searchInput() {
  return palette().getByRole('combobox', {name: 'Search all Trees'})
}

function option(name: RegExp) {
  return palette().getByRole('option', {name})
}

function searchMarks() {
  return [...(CSS.highlights.get('search-match') ?? [])].map(range => {
    const turn = range.startContainer.parentElement?.closest(
      '[data-turn], [data-chat-turn]'
    )

    const id =
      turn?.getAttribute('data-turn') ?? turn?.getAttribute('data-chat-turn')

    const text = range.startContainer.textContent ?? ''

    return `${id}:${text.slice(range.startOffset, range.endOffset)}`
  })
}

describe('search', () => {
  it('opens with ⌘K on Recent, the Tree last opened from search first, and Enter opens it, putting it first', async () => {
    const older = savedTree({title: 'Old trip'})

    const newer = savedTree({
      title: 'New trip',
      lastActiveAt: '2026-10-20T12:00:00.000Z',
    })

    const searched = savedTree({title: 'Searched trip'})

    const main = fakeMain({
      trees: [older, newer, searched],
      layout: {recentSearchTreeIds: [searched.id]},
    })

    globalThis.window.uz = main
    await renderApp()

    await userEvent.keyboard('{Meta>}k{/Meta}')

    await expect.element(searchInput()).toHaveFocus()
    await expect
      .element(palette().getByRole('group', {name: 'Recent'}))
      .toBeVisible()
    await expect
      .poll(() =>
        palette()
          .getByRole('option')
          .elements()
          .map(element => element.textContent)
      )
      .toEqual([
        expect.stringContaining('Searched trip'),
        expect.stringContaining('New trip'),
        expect.stringContaining('Old trip'),
      ])

    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}')

    await expect.element(palette()).not.toBeInTheDocument()
    await expect
      .element(page.getByRole('heading', {name: 'Old trip'}))
      .toBeVisible()
    expect(layoutUpdates(main)).toContainEqual({
      type: 'layout.update',
      changes: {recentSearchTreeIds: [older.id, searched.id]},
    })
  })

  it('picks the top result once new ones arrive, and opens none of the last ones on Enter while they load', async () => {
    const lisbon = savedTree({title: 'Lisbon notes'})
    const porto = savedTree({title: 'Porto notes'})
    const main = fakeMain({trees: [lisbon, porto]})
    const held = Promise.withResolvers<void>()

    function hitOn(tree: Tree) {
      const exchange = searchExchange(tree, null, 'Where?', 'There.')

      return {
        treeId: tree.id,
        titleMatch: true,
        providers: ['claude'],
        matchCount: 1,
        best: replyMatch(exchange, ''),
        matches: [replyMatch(exchange, '')],
      }
    }

    const hits = [hitOn(lisbon), hitOn(porto)]

    globalThis.window.uz = {
      ...main,
      send: (async (command: Command) => {
        if (command.type !== 'search.trees') return main.send(command)

        if (command.query === 'notes') return {ok: true, value: {hits}}

        await held.promise

        return {ok: true, value: {hits: hits.toReversed()}}
      }) as Bridge['send'],
    }
    await renderApp()
    await userEvent.keyboard('{Meta>}k{/Meta}')
    await expect.element(searchInput()).toHaveFocus()
    await searchInput().fill('notes')
    await expect
      .element(option(/Lisbon notes/))
      .toHaveAttribute('aria-selected', 'true')

    await searchInput().fill('notes p')
    await userEvent.keyboard('{Enter}')
    await expect.element(palette()).toBeVisible()
    expect(sentOf(main, 'tree.open')).toEqual([])

    held.resolve()
    await expect
      .element(option(/Porto notes/))
      .toHaveAttribute('aria-selected', 'true')
    await userEvent.keyboard('{Enter}')

    await expect
      .element(page.getByRole('heading', {name: 'Porto notes'}))
      .toBeVisible()
  })

  it('says in words that a search failed and how to try again', async () => {
    const main = fakeMain({trees: [savedTree({title: 'Trip planning'})]})
    globalThis.window.uz = {
      ...main,
      send: (async (command: Command) =>
        command.type === 'search.trees'
          ? {
              ok: false,
              error: {code: 'handler-failed', message: 'The disk is full.'},
            }
          : main.send(command)) as Bridge['send'],
    }
    await renderApp()

    await userEvent.keyboard('{Meta>}k{/Meta}')
    await expect.element(searchInput()).toHaveFocus()
    await userEvent.keyboard('trip')

    await expect
      .element(palette().getByText('Search didn’t work: The disk is full.'))
      .toBeVisible()
    await expect
      .element(palette().getByText('Change the search to try again.'))
      .toBeVisible()
  })

  it('shows a Tree’s best match, every match with → and back to the Tree with ←, and opens a match at its Turn with only its matches marked, until an Esc that leaves the slideout open', async () => {
    const tree = savedTree({title: 'Trip planning'})
    const first = searchExchange(tree, null, 'Where?', 'Lisbon has trams.')

    const second = searchExchange(
      tree,
      first.reply.id,
      'And then?',
      'Then Porto, then back to Lisbon.'
    )

    const main = fakeMain({
      trees: [tree],
      prompts: [first.prompt, second.prompt],
      replies: [first.reply, second.reply],
      searchHits: [
        {
          treeId: tree.id,
          titleMatch: false,
          providers: ['claude'],
          matchCount: 2,
          best: replyMatch(first, ''),
          matches: [
            replyMatch(first, ''),
            replyMatch(second, 'Then Porto, then back to '),
          ],
        },
      ],
    })

    globalThis.window.uz = main
    await renderApp()
    await page.getByRole('button', {name: 'Search all Trees'}).click()

    await searchInput().fill('lisbon')

    await expect
      .element(palette().getByRole('button', {name: '▸ 1 more in this Tree'}))
      .toBeVisible()
    expect(sentOf(main, 'search.trees').at(-1)).toEqual({
      type: 'search.trees',
      query: 'lisbon',
      filters: NO_SEARCH_FILTERS,
      sort: 'best',
    })

    await userEvent.keyboard('{ArrowRight}')
    await expect.element(option(/Porto/)).toBeVisible()
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{ArrowLeft}')
    await expect.element(option(/Porto/)).not.toBeInTheDocument()
    await expect
      .element(option(/Trip planning/))
      .toHaveAttribute('aria-selected', 'true')

    await userEvent.keyboard('{ArrowRight}{ArrowDown}{ArrowDown}{Enter}')

    await expect
      .poll(searchMarks)
      .toEqual([`${second.reply.id}:Lisbon`, `${second.reply.id}:Lisbon`])
    await expect
      .element(page.getByRole('heading', {name: 'Trip planning'}))
      .toBeVisible()

    await userEvent.keyboard('{Escape}')

    await expect.poll(searchMarks).toEqual([])
    expect(page.getByRole('dialog', {name: 'Chat'}).element()).toHaveAttribute(
      'data-open'
    )
  })

  it('leaves the marks when Esc closes a Tree’s menu or its rename field', async () => {
    const tree = savedTree({title: 'Trip planning'})
    const exchange = searchExchange(tree, null, 'Where?', 'Lisbon has trams.')

    const main = fakeMain({
      trees: [tree],
      prompts: [exchange.prompt],
      replies: [exchange.reply],
      searchHits: [
        {
          treeId: tree.id,
          titleMatch: false,
          providers: ['claude'],
          matchCount: 1,
          best: replyMatch(exchange, ''),
          matches: [replyMatch(exchange, '')],
        },
      ],
    })

    globalThis.window.uz = main
    await renderApp()
    await page.getByRole('button', {name: 'Search all Trees'}).click()

    await searchInput().fill('lisbon')

    await expect.element(option(/Trip planning/)).toBeVisible()
    await userEvent.keyboard('{Enter}')

    const marked = [
      `${exchange.reply.id}:Lisbon`,
      `${exchange.reply.id}:Lisbon`,
    ]

    await expect.poll(searchMarks).toEqual(marked)

    const actions = page.getByRole('button', {
      name: 'Actions for Trip planning',
    })

    await actions.click()
    await expect.element(page.getByRole('menu')).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await expect.element(page.getByRole('menu')).not.toBeInTheDocument()
    expect(searchMarks()).toEqual(marked)

    await actions.click()
    await page.getByRole('menuitem', {name: 'Rename'}).click()
    const input = page.getByRole('textbox', {name: 'Tree name'})
    await expect.element(input).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await expect.element(input).not.toBeInTheDocument()
    expect(searchMarks()).toEqual(marked)
  })

  it('stops a streaming Reply on Esc and leaves the marks, and the next Esc clears them', async () => {
    const tree = savedTree({title: 'Trip planning'})
    const exchange = searchExchange(tree, null, 'Where?', 'Lisbon has trams.')

    const main = fakeMain({
      trees: [tree],
      prompts: [exchange.prompt],
      replies: [exchange.reply],
      searchHits: [
        {
          treeId: tree.id,
          titleMatch: false,
          providers: ['claude'],
          matchCount: 1,
          best: replyMatch(exchange, ''),
          matches: [replyMatch(exchange, '')],
        },
      ],
    })

    globalThis.window.uz = main
    await renderApp()
    await page.getByRole('button', {name: 'Search all Trees'}).click()

    await searchInput().fill('lisbon')

    await expect.element(option(/Trip planning/)).toBeVisible()
    await userEvent.keyboard('{Enter}')

    const marked = [
      `${exchange.reply.id}:Lisbon`,
      `${exchange.reply.id}:Lisbon`,
    ]

    await expect.poll(searchMarks).toEqual(marked)

    const slideout = page.getByRole('dialog', {name: 'Chat'})
    await slideout.getByRole('textbox', {name: 'Prompt'}).fill('And then?')
    await userEvent.keyboard('{Enter}')

    const streaming = main.replies.at(-1)

    if (!streaming) throw new Error('No Reply was started')

    const ids = {treeId: tree.id, replyId: streaming.id}
    main.publish({...ids, type: 'TEXT_DELTA', delta: 'Porto'})
    await expect.element(slideout.getByText('Porto')).toBeVisible()

    await userEvent.keyboard('{Escape}')

    expect(sentOf(main, 'reply.stop')).toEqual([{type: 'reply.stop', ...ids}])
    expect(searchMarks()).toEqual(marked)

    main.publish({...ids, type: 'RUN_FINISHED', status: 'stopped'})
    await expect.element(slideout.getByText('Stopped')).toBeVisible()
    await userEvent.keyboard('{Escape}')

    await expect.poll(searchMarks).toEqual([])
    expect(slideout.element()).toHaveAttribute('data-open')
  })

  it('says nothing matches with these filters, and clears them', async () => {
    const main = fakeMain({trees: [savedTree({title: 'Trip'})]})
    globalThis.window.uz = main
    await renderApp()
    await userEvent.keyboard('{Meta>}k{/Meta}')
    await palette().getByRole('button', {name: 'Titles only'}).click()

    await searchInput().fill('zzz')

    await expect
      .element(
        palette().getByText(/^No Trees match “zzz” with these filters\./)
      )
      .toBeVisible()

    await palette().getByRole('button', {name: 'Clear filters'}).click()

    await expect
      .element(palette().getByText(/^No Trees match “zzz”\.$/))
      .toBeVisible()
    expect(sentOf(main, 'search.trees').at(-1)).toMatchObject({
      filters: NO_SEARCH_FILTERS,
    })
  })
})
