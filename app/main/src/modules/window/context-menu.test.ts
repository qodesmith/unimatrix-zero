import type {RightClick} from './context-menu'
import type {Event, MenuItemConstructorOptions, WebContents} from 'electron'

import {fromPartial} from '@total-typescript/shoehorn'
import {expect, it, vi} from 'vitest'

import {contextMenuTemplate, offerContextMenu} from './context-menu'

const NO_EDITS = {
  canUndo: false,
  canRedo: false,
  canCut: false,
  canCopy: false,
  canPaste: false,
  canDelete: false,
  canSelectAll: false,
  canEditRichly: false,
}

function rightClick(click: Partial<RightClick>): RightClick {
  return {
    isEditable: false,
    selectionText: '',
    linkURL: '',
    editFlags: NO_EDITS,
    ...click,
  }
}

function shown(items: MenuItemConstructorOptions[]) {
  return items.map(item =>
    item.type === 'separator'
      ? '---'
      : `${item.role ?? item.label}${item.enabled === false ? ' (off)' : ''}`
  )
}

it('offers cut, copy, paste and select all in a field, each off when it can’t act', () => {
  const items = contextMenuTemplate(
    rightClick({
      isEditable: true,
      editFlags: {...NO_EDITS, canPaste: true, canSelectAll: true},
    }),
    async () => {}
  )

  expect(shown(items)).toEqual([
    'cut (off)',
    'copy (off)',
    'paste',
    '---',
    'selectAll',
  ])
})

it('offers Copy Link on a link, above the rest, and copies the link’s address', () => {
  const copied: string[] = []

  const items = contextMenuTemplate(
    rightClick({
      linkURL: 'https://example.com/',
      selectionText: 'example',
      editFlags: {...NO_EDITS, canCopy: true},
    }),
    async text => {
      copied.push(text)
    }
  )

  items[0]?.click?.(fromPartial({}), undefined, fromPartial({}))

  expect(shown(items)).toEqual(['Copy Link', '---', 'copy', '---', 'selectAll'])
  expect(copied).toEqual(['https://example.com/'])
})

type RightClickListener = (event: Event, params: RightClick) => void

function fakeContents() {
  const listeners: RightClickListener[] = []

  const contents = {
    on: vi.fn<(event: string, listener: RightClickListener) => void>(
      (event, listener) => {
        if (event === 'context-menu') listeners.push(listener)
      }
    ),
  }

  function fire(params: RightClick) {
    for (const listener of listeners) listener(fromPartial<Event>({}), params)
  }

  return {contents, fire}
}

it('pops up the menu on a right-click that has items, and none on one that has none', () => {
  const {contents, fire} = fakeContents()
  const popup = vi.fn<(items: MenuItemConstructorOptions[]) => void>()

  offerContextMenu(fromPartial<WebContents>(contents), popup, async () => {})
  fire(rightClick({}))
  fire(rightClick({selectionText: 'A Reply'}))

  expect(popup.mock.calls.map(([items]) => shown(items))).toEqual([
    ['copy', '---', 'selectAll'],
  ])
})
