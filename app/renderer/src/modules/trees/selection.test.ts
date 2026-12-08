import type {Selection} from './selection'

import {describe, expect, it} from 'vitest'

import {NO_SELECTION, clicked} from './selection'

const visible = ['a', 'b', 'c', 'd', 'e']

function click(
  selection: Selection,
  treeId: string,
  keys: {toggle?: boolean; range?: boolean} = {},
  openTreeId: string | null = null
) {
  return clicked(
    selection,
    {treeId, toggle: keys.toggle ?? false, range: keys.range ?? false},
    {visible, openTreeId}
  )
}

describe('clicking a Tree', () => {
  it('opens it and clears the selection', () => {
    expect(click({ids: ['a', 'b'], anchor: 'b'}, 'd')).toEqual({
      selection: {ids: [], anchor: 'd'},
      opens: 'd',
    })
  })

  it('with ⌘ adds it, taking the open Tree along, and opens nothing', () => {
    expect(click(NO_SELECTION, 'c', {toggle: true}, 'a')).toEqual({
      selection: {ids: ['a', 'c'], anchor: 'c'},
      opens: null,
    })
  })

  it('with ⌘ takes a selected Tree out', () => {
    expect(
      click({ids: ['a', 'c'], anchor: 'c'}, 'a', {toggle: true}, 'a')
    ).toEqual({selection: {ids: ['c'], anchor: 'a'}, opens: null})
  })

  it('with Shift selects the visible run from the last one clicked', () => {
    expect(click({ids: ['d'], anchor: 'd'}, 'b', {range: true})).toEqual({
      selection: {ids: ['b', 'c', 'd'], anchor: 'd'},
      opens: null,
    })
  })

  it('with Shift starts the run at the open Tree when nothing was clicked', () => {
    expect(click(NO_SELECTION, 'c', {range: true}, 'a').selection.ids).toEqual([
      'a',
      'b',
      'c',
    ])
  })

  it('with Shift selects just it when the run’s start is hidden', () => {
    expect(
      click({ids: [], anchor: 'gone'}, 'c', {range: true}).selection.ids
    ).toEqual(['c'])
  })
})
