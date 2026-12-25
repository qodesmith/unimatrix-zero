import type {RestoreChoices} from './restore/machine'
import type {RestorePreview} from '@uz/contract/archives'
import type {PermissionMode} from '@uz/contract/permissions'

import {GIB} from '@uz/contract/sizes'
import {describe, expect, it} from 'vitest'

import {
  grantsRestored,
  narrowedHere,
  permissionChoices,
  restoredTrees,
  wideningMode,
  widerRestored,
} from './restore-permissions'

const OSLO = '00000000-0000-4000-8000-000000000001'
const LISBON = '00000000-0000-4000-8000-000000000002'
const KYOTO = '00000000-0000-4000-8000-000000000003'

const GRANTS = [{kind: 'host', host: 'example.com'}] as const

function preview(
  here: PermissionMode,
  archived: PermissionMode | null,
  restored: PermissionMode | null = 'auto-accept-edits'
): RestorePreview {
  return {
    archiveId: '00000000-0000-4000-8000-0000000000aa',
    name: 'Everything.uzarchive',
    createdAt: '2026-12-13T12:00:00.000Z',
    added: [{treeId: OSLO, title: 'Oslo', turns: 2}],
    different: [
      {
        treeId: LISBON,
        title: 'Lisbon',
        archivedOnly: 1,
        localOnly: 0,
        keepsLinkedFolder: false,
        missing: null,
      },
    ],
    same: [],
    hasSettings: archived !== null,
    globalMode: {here, archived},
    archivedPermissions: [
      {treeId: OSLO, title: 'Oslo', permissionMode: restored, grants: []},
      {
        treeId: LISBON,
        title: 'Lisbon',
        permissionMode: null,
        grants: [...GRANTS],
      },
    ],
    ownModesHere: [
      {treeId: KYOTO, title: 'Kyoto', permissionMode: 'full-access'},
      {treeId: LISBON, title: 'Lisbon', permissionMode: 'full-access'},
    ],
    needed: GIB,
    free: 10 * GIB,
  }
}

const CHOICES: RestoreChoices = {
  useArchived: [],
  useSettings: false,
  keepOwnModes: [],
  keepGrants: [],
  keepHere: [],
}

function ids(trees: {treeId: string}[]) {
  return trees.map(({treeId}) => treeId)
}

describe('a restored Tree’s own mode', () => {
  it('is listed when the global mode is narrower: Auto-accept edits under Supervised', () => {
    expect(ids(widerRestored(preview('supervised', null), CHOICES))).toEqual([
      OSLO,
    ])
  })

  it('is listed when neither mode contains the other: Auto under Auto-accept edits', () => {
    expect(
      ids(widerRestored(preview('auto-accept-edits', null, 'auto'), CHOICES))
    ).toEqual([OSLO])
  })

  it('isn’t listed when the global mode covers it', () => {
    expect(widerRestored(preview('full-access', null), CHOICES)).toEqual([])
    expect(
      widerRestored(preview('supervised', null, 'supervised'), CHOICES)
    ).toEqual([])
  })

  it('is compared against the archive’s mode once its Settings are used', () => {
    const widening = preview('supervised', 'full-access', 'full-access')

    expect(ids(widerRestored(widening, CHOICES))).toEqual([OSLO])
    expect(widerRestored(widening, {...CHOICES, useSettings: true})).toEqual([])
  })
})

describe('the widening line', () => {
  it('names the archive’s mode only when this computer’s doesn’t cover it', () => {
    expect(wideningMode(preview('supervised', 'full-access'))).toBe(
      'full-access'
    )
    expect(wideningMode(preview('full-access', 'supervised'))).toBeNull()
  })
})

describe('a restored Tree’s grants', () => {
  it('are listed only for a Tree the Restore writes', () => {
    const shown = preview('full-access', null)

    expect(grantsRestored(shown, CHOICES)).toEqual([])
    expect(
      ids(grantsRestored(shown, {...CHOICES, useArchived: [LISBON]}))
    ).toEqual([LISBON])
  })
})

describe('the Permissions list', () => {
  it('lists a Tree’s wider mode and its grants together, and only its grants once the Settings used cover the mode', () => {
    const widening = {
      ...preview('supervised', 'full-access'),
      archivedPermissions: [
        {
          treeId: OSLO,
          title: 'Oslo',
          permissionMode: 'full-access',
          grants: [...GRANTS],
        },
      ],
    } satisfies RestorePreview

    expect(restoredTrees(widening, CHOICES)).toEqual([
      {treeId: OSLO, title: 'Oslo', wideMode: 'full-access', grants: GRANTS},
    ])
    expect(restoredTrees(widening, {...CHOICES, useSettings: true})).toEqual([
      {treeId: OSLO, title: 'Oslo', wideMode: null, grants: GRANTS},
    ])
  })
})

describe('the Trees here', () => {
  it('are listed when the archive’s Settings would narrow the global mode and are used', () => {
    const narrowing = preview('full-access', 'supervised')

    expect(narrowedHere(narrowing, CHOICES)).toEqual([])
    expect(
      ids(narrowedHere(narrowing, {...CHOICES, useSettings: true}))
    ).toEqual([KYOTO, LISBON])
  })

  it('leave out one the Restore replaces', () => {
    expect(
      ids(
        narrowedHere(preview('full-access', 'supervised'), {
          ...CHOICES,
          useSettings: true,
          useArchived: [LISBON],
        })
      )
    ).toEqual([KYOTO])
  })
})

describe('the request’s choices', () => {
  it('switch every listed Tree here but the unticked ones, and keep only what the lists show', () => {
    const choices = {
      ...CHOICES,
      useSettings: true,
      keepOwnModes: [OSLO, LISBON],
      keepGrants: [LISBON],
      keepHere: [LISBON],
    }

    expect(
      permissionChoices(preview('full-access', 'supervised'), choices)
    ).toEqual({keepOwnModes: [OSLO], keepGrants: [], switchToGlobal: [KYOTO]})
  })
})
