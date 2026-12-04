import type {PermissionMode} from '@uz/contract/permissions'

import {describe, expect, it} from 'vitest'

import {listedOnNarrowing} from './narrowing'

const trees = (
  ['full-access', 'auto', 'auto-accept-edits', 'supervised', null] as const
).map(permissionMode => ({permissionMode}))

function listed(from: PermissionMode, to: PermissionMode) {
  return listedOnNarrowing(trees, from, to).map(tree => tree.permissionMode)
}

describe('listedOnNarrowing', () => {
  it.each<[PermissionMode, PermissionMode, (PermissionMode | null)[]]>([
    ['full-access', 'supervised', ['full-access', 'auto', 'auto-accept-edits']],
    ['auto', 'auto-accept-edits', ['full-access', 'auto']],
    ['auto-accept-edits', 'auto', ['full-access', 'auto-accept-edits']],
    ['full-access', 'auto', ['full-access', 'auto-accept-edits']],
    ['auto', 'supervised', ['full-access', 'auto', 'auto-accept-edits']],
  ])('%s → %s lists Trees on %j', (from, to, expected) => {
    expect(listed(from, to)).toEqual(expected)
  })

  it.each<[PermissionMode, PermissionMode]>([
    ['supervised', 'auto'],
    ['auto', 'full-access'],
    ['supervised', 'auto-accept-edits'],
    ['auto', 'auto'],
  ])('%s → %s only widens, so it lists no Tree', (from, to) => {
    expect(listed(from, to)).toEqual([])
  })
})
