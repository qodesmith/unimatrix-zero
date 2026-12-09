import {RECENT_SEARCH_TREES} from '@uz/contract/layout'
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

  it('shows the newest few, leaving out the oldest', () => {
    const trees = Array.from({length: RECENT_SEARCH_TREES + 1}, (_, n) =>
      treeActive(`t${n}`, n + 1)
    )

    expect(recentTrees(trees, []).map(tree => tree.id)).not.toContain('t0')
    expect(recentTrees(trees, [])).toHaveLength(RECENT_SEARCH_TREES)
  })
})

describe('withRecent', () => {
  it('moves a Tree already there to the front, once', () => {
    expect(withRecent(['a', 'b', 'c'], 'b')).toEqual(['b', 'a', 'c'])
  })

  it('drops the oldest once full', () => {
    const ids = Array.from({length: RECENT_SEARCH_TREES}, (_, n) => `t${n}`)

    expect(withRecent(ids, 'new')).toEqual(['new', ...ids.slice(0, -1)])
  })
})
