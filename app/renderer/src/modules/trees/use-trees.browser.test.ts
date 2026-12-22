import type {Bridge} from '@uz/contract/bridge'
import type {Command, OpenTree} from '@uz/contract/commands'
import type {AppEvent} from '@uz/contract/events'
import type {Tree} from '@uz/contract/trees'

import {
  openTreeNow,
  useChatOpenForReports,
  useTreeOpenForReports,
} from '#modules/reports/main'
import {fromPartial} from '@total-typescript/shoehorn'
import {createElement, useState} from 'react'
import {expect, it, vi} from 'vitest'
import {render} from 'vitest-browser-react'
import {page} from 'vitest/browser'

import {useTrees} from './use-trees'

const OPENERS = ['Sidebar', 'Search', 'New Tree'] as const

type Opener = (typeof OPENERS)[number]

function savedTree(): Tree {
  return fromPartial({
    id: crypto.randomUUID(),
    lastActiveAt: '2026-11-01T12:00:00.000Z',
    unseenFailure: false,
  })
}

function Canvas({treeId, throws}: {treeId: string; throws: boolean}) {
  const [chatOpen, setChatOpen] = useState(false)
  useTreeOpenForReports(treeId)
  useChatOpenForReports(treeId, chatOpen)

  if (throws) throw new Error('Oops')

  return createElement(
    'button',
    {onClick: () => setChatOpen(true)},
    `Chat in ${treeId}`
  )
}

interface WindowProps {
  /** The Tree each opener opens; New Tree always creates the second. */
  target: () => string
  throwing: string | null
}

function Window({target, throwing}: WindowProps) {
  const {trees, openTree, open, openFromSearch, create} = useTrees()

  const run: Record<Opener, () => Promise<void>> = {
    Sidebar: async () => open(target()),
    Search: async () => openFromSearch(target(), null, ''),
    'New Tree': create,
  }

  return [
    ...OPENERS.map(name =>
      createElement(
        'button',
        {key: name, onClick: () => void run[name]()},
        name
      )
    ),
    createElement('p', {key: 'count'}, `${trees.length} Trees`),
    openTree &&
      createElement(Canvas, {
        key: openTree.id,
        treeId: openTree.id,
        throws: openTree.id === throwing,
      }),
  ]
}

function chat(tree: Tree) {
  return page.getByRole('button', {name: `Chat in ${tree.id}`})
}

async function openWindow({secondThrows = false} = {}) {
  const first = savedTree()
  const second = savedTree()
  const listeners = new Set<(event: AppEvent) => void>()
  const atError: OpenTree[] = []
  let target = first.id

  function publish(event: AppEvent) {
    for (const listener of listeners) listener(event)
  }

  globalThis.window.uz = fromPartial<Bridge>({
    subscribe: (listener: (event: AppEvent) => void) => {
      listeners.add(listener)

      return () => listeners.delete(listener)
    },
    send: async (command: Command) => {
      if (command.type === 'tree.list') {
        return {ok: true, value: {trees: [first, second], collections: []}}
      }

      return {
        ok: true,
        value:
          command.type === 'tree.open' && command.treeId === first.id
            ? first
            : second,
      }
    },
  })

  await render(
    createElement(Window, {
      target: () => target,
      throwing: secondThrows ? second.id : null,
    }),
    // React's default reports to the window here, which fails the Vitest run.
    {createRootOptions: {onUncaughtError: () => atError.push(openTreeNow())}}
  )
  await expect.element(page.getByText('2 Trees')).toBeVisible()

  return {
    first,
    second,
    atError,
    publish,
    open: async (tree: Tree, opener: Opener) => {
      target = tree.id
      await page.getByRole('button', {name: opener}).click()
    },
    openInChatMode: async (tree: Tree) => {
      target = tree.id
      await page.getByRole('button', {name: 'Sidebar'}).click()
      await chat(tree).click()
      await expect.poll(openTreeNow).toEqual({treeId: tree.id, chatOpen: true})
    },
  }
}

it.each(OPENERS)(
  'names the new Tree, without the old one’s chat mode, when its first render throws: %s',
  async opener => {
    const {first, second, atError, open, openInChatMode} = await openWindow({
      secondThrows: true,
    })

    await openInChatMode(first)
    await open(second, opener)

    await expect
      .poll(() => atError)
      .toEqual([{treeId: second.id, chatOpen: false}])
  }
)

it('keeps chat mode open when the open Tree is opened again', async () => {
  const {first, open, openInChatMode} = await openWindow()
  const send = vi.spyOn(globalThis.window.uz, 'send')

  await openInChatMode(first)
  send.mockClear()
  await open(first, 'Search')
  await expect.poll(() => send.mock.settledResults.length).toBe(1)

  expect(openTreeNow()).toEqual({treeId: first.id, chatOpen: true})
})

it('names no Tree once the open one is deleted, and names it again when it is restored', async () => {
  const {first, publish, openInChatMode} = await openWindow()

  await openInChatMode(first)
  publish({type: 'TREE_DELETED', treeId: first.id})
  await expect.poll(openTreeNow).toEqual({treeId: null, chatOpen: false})

  publish({type: 'TREE_CREATED', tree: first})
  await expect.poll(openTreeNow).toEqual({treeId: first.id, chatOpen: false})
})
