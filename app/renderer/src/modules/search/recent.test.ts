import {describe, expect, it} from 'vitest'

import {recentTrees, withRecent} from './recent'

function treeActive(id: string, day: number) {
  return {
    id,
    lastActiveAt: `2026-12-${String(day).padStart(2, '0')}T12:00:00.000Z`,
  }
}

describe('recentTrees', () => {
  it('lists the Trees last opened from search first, then the rest by activity, skipping one gone', () => {
    const trees = [
      treeActive('old', 1),
      treeActive('newest', 9),
      treeActive('searched', 2),
      treeActive('also-searched', 3),
      treeActive('middle', 5),
    ]

    expect(
      recentTrees(trees, ['searched', 'gone', 'also-searched']).map(
        tree => tree.id
      )
    ).toEqual(['searched', 'also-searched', 'newest', 'middle', 'old'])
  })

  it('shows up to 8', () => {
    const trees = Array.from({length: 9}, (_, n) => treeActive(`t${n}`, n + 1))

    expect(recentTrees(trees, [])).toHaveLength(8)
  })
})

describe('withRecent', () => {
  it('puts a Tree first once, keeping 8', () => {
    const ids = Array.from({length: 8}, (_, n) => `tree-${n}`)

    expect(withRecent(ids, 'tree-3')).toEqual([
      'tree-3',
      'tree-0',
      'tree-1',
      'tree-2',
      'tree-4',
      'tree-5',
      'tree-6',
      'tree-7',
    ])
    expect(withRecent(ids, 'new')).toEqual(['new', ...ids.slice(0, 7)])
  })
})
