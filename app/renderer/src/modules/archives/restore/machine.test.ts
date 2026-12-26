import type {RestoreEvent, RestoreState} from './machine'
import type {RestorePreview} from '@uz/contract/archives'

import {GIB, MIB} from '@uz/contract/sizes'
import {describe, expect, it} from 'vitest'

import {initialRestore, restoreTransition} from './machine'

const LISBON = '00000000-0000-4000-8000-000000000001'
const ROME = '00000000-0000-4000-8000-000000000002'
const OSLO = '00000000-0000-4000-8000-000000000003'
const PARIS = '00000000-0000-4000-8000-000000000004'

const NO_KEEPS = {keepOwnModes: [], keepGrants: [], keepHere: []}

const PREVIEW: RestorePreview = {
  archiveId: '00000000-0000-4000-8000-0000000000aa',
  name: 'Everything.uzarchive',
  createdAt: '2026-12-13T12:00:00.000Z',
  added: [],
  different: [
    {
      treeId: LISBON,
      title: 'Lisbon',
      archivedOnly: 2,
      localOnly: 0,
      keepsLinkedFolder: true,
      missing: null,
    },
    {
      treeId: ROME,
      title: 'Rome',
      archivedOnly: 0,
      localOnly: 3,
      keepsLinkedFolder: true,
      missing: null,
    },
  ],
  same: [],
  hasSettings: true,
  globalMode: {here: 'full-access', archived: 'supervised'},
  archivedPermissions: [
    {
      treeId: LISBON,
      title: 'Lisbon',
      permissionMode: 'full-access',
      grants: [{kind: 'host', host: 'example.com'}],
    },
  ],
  ownModesHere: [{treeId: PARIS, title: 'Paris', permissionMode: 'auto'}],
  needed: 40 * MIB,
  free: 100 * GIB,
}

const OTHER: RestorePreview = {
  ...PREVIEW,
  archiveId: '00000000-0000-4000-8000-0000000000bb',
}

const opening = {status: 'opening', request: 'r1'} satisfies RestoreState
const refused = {status: 'refused', error: 'Not an Archive.'} as const

const choosing = {
  status: 'choosing',
  preview: PREVIEW,
  useArchived: [],
  useSettings: false,
  ...NO_KEEPS,
  error: null,
} satisfies RestoreState

const usingRome = {
  status: 'choosing',
  preview: PREVIEW,
  useArchived: [ROME],
  useSettings: false,
  ...NO_KEEPS,
  error: null,
} satisfies RestoreState

const confirming = {
  status: 'confirming',
  preview: PREVIEW,
  useArchived: [ROME],
  useSettings: false,
  ...NO_KEEPS,
} satisfies RestoreState

const restoring = {
  status: 'restoring',
  preview: PREVIEW,
  useArchived: [ROME],
  useSettings: false,
  ...NO_KEEPS,
} satisfies RestoreState

// @ts-expect-error only choosing holds main's refusal of a restore
void ({...restoring, error: 'Disk full'} satisfies RestoreState)

const ALL: RestoreEvent[] = [
  {type: 'openAsked', request: 'r2'},
  {type: 'opened', request: 'r1', preview: OTHER},
  {type: 'openFailed', request: 'r1', error: 'Unreadable.'},
  {type: 'chose', treeId: LISBON, useArchived: true},
  {type: 'settingsChosen', useSettings: true},
  {type: 'keepChosen', what: 'ownMode', treeId: LISBON, keep: true},
  {type: 'switchChosen', treeId: PARIS, switched: false},
  {type: 'restorePressed'},
  {type: 'deleteConfirmed'},
  {type: 'deleteCanceled'},
  {type: 'restored'},
  {type: 'restoreFailed', error: 'Disk full.'},
  {type: 'dismissed'},
]

function except(...types: RestoreEvent['type'][]) {
  return ALL.filter(event => !types.includes(event.type))
}

describe('the Restore machine', () => {
  describe('closed', () => {
    it('opens a dropped, picked or system-opened Archive', () => {
      expect(
        restoreTransition(initialRestore, {type: 'openAsked', request: 'r2'})
      ).toEqual({status: 'opening', request: 'r2'})
    })

    it('ignores every other event', () => {
      for (const event of except('openAsked')) {
        expect(restoreTransition(initialRestore, event)).toBe(initialRestore)
      }
    })
  })

  describe('opening', () => {
    it('shows the preview main answered for this request', () => {
      expect(
        restoreTransition(opening, {
          type: 'opened',
          request: 'r1',
          preview: PREVIEW,
        })
      ).toEqual(choosing)
    })

    it('holds main’s refusal for this request', () => {
      expect(
        restoreTransition(opening, {
          type: 'openFailed',
          request: 'r1',
          error: 'Needs a newer app.',
        })
      ).toEqual({status: 'refused', error: 'Needs a newer app.'})
    })

    it('ignores an answer to an earlier request', () => {
      expect(
        restoreTransition(opening, {
          type: 'opened',
          request: 'r0',
          preview: PREVIEW,
        })
      ).toBe(opening)
      expect(
        restoreTransition(opening, {
          type: 'openFailed',
          request: 'r0',
          error: 'Gone.',
        })
      ).toBe(opening)
    })

    it('closes when dismissed', () => {
      expect(restoreTransition(opening, {type: 'dismissed'})).toBe(
        initialRestore
      )
    })

    it('ignores another Archive and every other event while it opens one', () => {
      for (const event of except('opened', 'openFailed', 'dismissed')) {
        expect(restoreTransition(opening, event)).toBe(opening)
      }
    })
  })

  describe('refused', () => {
    it('opens another Archive', () => {
      expect(
        restoreTransition(refused, {type: 'openAsked', request: 'r2'})
      ).toEqual({status: 'opening', request: 'r2'})
    })

    it('closes when dismissed', () => {
      expect(restoreTransition(refused, {type: 'dismissed'})).toBe(
        initialRestore
      )
    })

    it('ignores every other event', () => {
      for (const event of except('openAsked', 'dismissed')) {
        expect(restoreTransition(refused, event)).toBe(refused)
      }
    })
  })

  describe('choosing', () => {
    it('opens another Archive in place of this one', () => {
      expect(
        restoreTransition(choosing, {type: 'openAsked', request: 'r2'})
      ).toEqual({status: 'opening', request: 'r2'})
    })

    it('sets a differing Tree to Use archived and back to Keep mine', () => {
      const both = restoreTransition(usingRome, {
        type: 'chose',
        treeId: LISBON,
        useArchived: true,
      })

      expect(both).toEqual({...usingRome, useArchived: [ROME, LISBON]})
      expect(
        restoreTransition(both, {
          type: 'chose',
          treeId: ROME,
          useArchived: false,
        })
      ).toEqual({...usingRome, useArchived: [LISBON]})
    })

    it('keeps the same state for a choice already made or a Tree that doesn’t differ', () => {
      expect(
        restoreTransition(usingRome, {
          type: 'chose',
          treeId: ROME,
          useArchived: true,
        })
      ).toBe(usingRome)
      expect(
        restoreTransition(choosing, {
          type: 'chose',
          treeId: OSLO,
          useArchived: true,
        })
      ).toBe(choosing)
    })

    it('uses the Settings only when the Archive holds them', () => {
      expect(
        restoreTransition(choosing, {type: 'settingsChosen', useSettings: true})
      ).toEqual({...choosing, useSettings: true})

      const noSettings = {
        ...choosing,
        preview: {...PREVIEW, hasSettings: false},
      }

      expect(
        restoreTransition(noSettings, {
          type: 'settingsChosen',
          useSettings: true,
        })
      ).toBe(noSettings)
    })

    it('keeps a restored Tree’s own mode or grants, and lets go of them again', () => {
      const kept = restoreTransition(choosing, {
        type: 'keepChosen',
        what: 'ownMode',
        treeId: LISBON,
        keep: true,
      })

      expect(kept).toEqual({...choosing, keepOwnModes: [LISBON]})

      const both = restoreTransition(kept, {
        type: 'keepChosen',
        what: 'grants',
        treeId: LISBON,
        keep: true,
      })

      expect(both).toEqual({
        ...choosing,
        keepOwnModes: [LISBON],
        keepGrants: [LISBON],
      })
      expect(
        restoreTransition(both, {
          type: 'keepChosen',
          what: 'ownMode',
          treeId: LISBON,
          keep: false,
        })
      ).toEqual({...choosing, keepGrants: [LISBON]})
      expect(
        restoreTransition(choosing, {
          type: 'keepChosen',
          what: 'ownMode',
          treeId: LISBON,
          keep: false,
        })
      ).toBe(choosing)
    })

    it('keeps the same state for a Tree the Archive holds no own mode or grants for', () => {
      expect(
        restoreTransition(choosing, {
          type: 'keepChosen',
          what: 'ownMode',
          treeId: ROME,
          keep: true,
        })
      ).toBe(choosing)
    })

    it('leaves a Tree here on its own mode when unticked, and ticks every one again when the Settings are chosen anew', () => {
      const settings = {...choosing, useSettings: true}

      const unticked = restoreTransition(settings, {
        type: 'switchChosen',
        treeId: PARIS,
        switched: false,
      })

      expect(unticked).toEqual({...settings, keepHere: [PARIS]})

      const off = restoreTransition(unticked, {
        type: 'settingsChosen',
        useSettings: false,
      })

      expect(
        restoreTransition(off, {type: 'settingsChosen', useSettings: true})
      ).toEqual(settings)
      expect(
        restoreTransition(settings, {
          type: 'switchChosen',
          treeId: LISBON,
          switched: false,
        })
      ).toBe(settings)
      expect(
        restoreTransition(settings, {
          type: 'switchChosen',
          treeId: PARIS,
          switched: true,
        })
      ).toBe(settings)
    })

    it('clears main’s refusal once the user changes a choice', () => {
      const failed = {...usingRome, error: 'Disk full.'}

      expect(
        restoreTransition(failed, {
          type: 'chose',
          treeId: LISBON,
          useArchived: true,
        })
      ).toEqual({...usingRome, useArchived: [ROME, LISBON]})
      expect(
        restoreTransition(failed, {type: 'settingsChosen', useSettings: true})
      ).toEqual({...usingRome, useSettings: true})
      expect(
        restoreTransition(failed, {
          type: 'keepChosen',
          what: 'ownMode',
          treeId: LISBON,
          keep: true,
        })
      ).toEqual({...usingRome, keepOwnModes: [LISBON]})
      expect(
        restoreTransition(failed, {
          type: 'switchChosen',
          treeId: PARIS,
          switched: false,
        })
      ).toEqual({...usingRome, keepHere: [PARIS]})
    })

    it('asks before a Use archived that deletes Turns', () => {
      expect(restoreTransition(usingRome, {type: 'restorePressed'})).toEqual(
        confirming
      )
    })

    it('restores straight away when Use archived deletes none of yours', () => {
      const usingLisbon = {...choosing, useArchived: [LISBON]}

      expect(restoreTransition(usingLisbon, {type: 'restorePressed'})).toEqual({
        ...restoring,
        useArchived: [LISBON],
      })
    })

    it('restores only the Settings when they are all it changes', () => {
      expect(
        restoreTransition(
          {...choosing, useSettings: true},
          {type: 'restorePressed'}
        )
      ).toEqual({...restoring, useArchived: [], useSettings: true})
    })

    it('restores added Trees with every differing one kept', () => {
      const adds = {
        ...choosing,
        preview: {...PREVIEW, added: [{treeId: OSLO, title: null, turns: 4}]},
      }

      expect(restoreTransition(adds, {type: 'restorePressed'})).toEqual({
        status: 'restoring',
        preview: adds.preview,
        useArchived: [],
        useSettings: false,
        ...NO_KEEPS,
      })
    })

    it('won’t restore when nothing would change', () => {
      expect(restoreTransition(choosing, {type: 'restorePressed'})).toBe(
        choosing
      )
    })

    it('won’t restore when the Archive doesn’t fit, and restores once it does at its limit', () => {
      const tight = {
        ...usingRome,
        preview: {...PREVIEW, needed: GIB, free: 2 * GIB - 1},
      }

      const fits = {...tight, preview: {...tight.preview, free: 2 * GIB}}

      expect(restoreTransition(tight, {type: 'restorePressed'})).toBe(tight)
      expect(restoreTransition(fits, {type: 'restorePressed'})).toEqual({
        ...confirming,
        preview: fits.preview,
      })
    })

    it('closes when dismissed', () => {
      expect(restoreTransition(choosing, {type: 'dismissed'})).toBe(
        initialRestore
      )
    })

    it('ignores every other event', () => {
      for (const event of except(
        'openAsked',
        'chose',
        'settingsChosen',
        'keepChosen',
        'switchChosen',
        'restorePressed',
        'dismissed'
      )) {
        expect(restoreTransition(choosing, event)).toBe(choosing)
      }
    })
  })

  describe('confirming', () => {
    it('restores on Delete', () => {
      expect(restoreTransition(confirming, {type: 'deleteConfirmed'})).toEqual(
        restoring
      )
    })

    it('goes back to the choices on Cancel', () => {
      expect(restoreTransition(confirming, {type: 'deleteCanceled'})).toEqual(
        usingRome
      )
    })

    it('ignores every other event, another Archive and dismissal included', () => {
      for (const event of except('deleteConfirmed', 'deleteCanceled')) {
        expect(restoreTransition(confirming, event)).toBe(confirming)
      }
    })
  })

  describe('restoring', () => {
    it('closes once restored', () => {
      expect(restoreTransition(restoring, {type: 'restored'})).toBe(
        initialRestore
      )
    })

    it('goes back to the choices with main’s refusal', () => {
      expect(
        restoreTransition(restoring, {
          type: 'restoreFailed',
          error: 'Disk full.',
        })
      ).toEqual({...usingRome, error: 'Disk full.'})
    })

    it('ignores every other event, dismissal and another Archive included', () => {
      for (const event of except('restored', 'restoreFailed')) {
        expect(restoreTransition(restoring, event)).toBe(restoring)
      }
    })
  })
})
