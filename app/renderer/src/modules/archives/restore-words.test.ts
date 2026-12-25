import type {RestorePreview} from '@uz/contract/archives'

import {GIB, MIB} from '@uz/contract/sizes'
import {afterEach, describe, expect, it, vi} from 'vitest'

import {
  archivedChoiceLine,
  archivedOnLine,
  droppedArchive,
  droppedFileRefusal,
  keepMineLine,
  nothingToRestoreLine,
  restoredLine,
  restoreSpaceLine,
} from './restore-words'

afterEach(() => {
  vi.unstubAllEnvs()
})

const LISBON = '00000000-0000-4000-8000-000000000001'

const EVERYTHING_HERE: RestorePreview = {
  archiveId: '00000000-0000-4000-8000-0000000000aa',
  name: 'Lisbon trip.uzarchive',
  createdAt: '2026-12-13T12:00:00.000Z',
  added: [],
  different: [],
  same: [{treeId: LISBON, title: 'Lisbon trip', turns: 4}],
  hasSettings: false,
  globalMode: {here: 'full-access', archived: null},
  archivedPermissions: [],
  ownModesHere: [],
  needed: 40 * MIB,
  free: 100 * GIB,
}

const DIFFERENT = {
  ...EVERYTHING_HERE,
  same: [],
  different: [
    {
      treeId: LISBON,
      title: 'Lisbon',
      archivedOnly: 2,
      localOnly: 1,
      keepsLinkedFolder: false,
      missing: null,
    },
  ],
}

function file(name: string) {
  return new File(['x'], name)
}

describe('a drop on the window', () => {
  it('takes the one Archive among the files, whatever the case of its extension', () => {
    const archive = file('Lisbon trip.UZARCHIVE')

    expect(droppedArchive([file('notes.txt'), archive])).toEqual({
      ok: true,
      file: archive,
    })
  })

  it('says only an Archive can be dropped there, and where to drop a file to attach it', () => {
    expect(droppedArchive([file('notes.txt')])).toEqual({
      ok: false,
      error:
        'Only an Archive (a .uzarchive file) can be dropped here. To attach a file to a Prompt, drop it on the Input.',
    })
  })

  it('asks for one Archive at a time', () => {
    expect(droppedArchive([file('a.uzarchive'), file('b.uzarchive')])).toEqual({
      ok: false,
      error: 'Drop one Archive at a time.',
    })
  })
})

describe('the choice for a Tree that differs', () => {
  const own = {
    archivedOnly: 0,
    localOnly: 0,
    keepsLinkedFolder: false,
    missing: null,
  }

  it('says Keep mine leaves out the Turns only the Archive has', () => {
    expect(keepMineLine({...own, archivedOnly: 1})).toBe(
      'Leaves out 1 Turn only the Archive has.'
    )
    expect(keepMineLine({...own, archivedOnly: 3})).toBe(
      'Leaves out 3 Turns only the Archive has.'
    )
  })

  it('says Keep mine leaves the Tree as it is when the Archive has no Turns of its own', () => {
    expect(keepMineLine({...own, localOnly: 1})).toBe(
      'Leaves your Tree as it is.'
    )
  })

  it('says Use archived deletes the Turns only you have', () => {
    const linked = {...own, keepsLinkedFolder: true}

    expect(archivedChoiceLine({...linked, localOnly: 1})).toBe(
      'Deletes 1 Turn only you have.'
    )
    expect(archivedChoiceLine({...linked, localOnly: 2})).toBe(
      'Deletes 2 Turns only you have.'
    )
  })

  it('says Use archived deletes none of yours when you have none of your own and the Tree keeps its Linked folder', () => {
    expect(
      archivedChoiceLine({...own, archivedOnly: 1, keepsLinkedFolder: true})
    ).toBe('Adds the archived Turns. None of yours are deleted.')
  })

  it('says Use archived puts the files back to the archived Snapshots, and the title and Collection, when the Tree doesn’t keep its Linked folder', () => {
    expect(archivedChoiceLine({...own, archivedOnly: 1})).toBe(
      'Adds the archived Turns. Its files go back to the archived Snapshots, and its title and Collection to the archived ones.'
    )
    expect(archivedChoiceLine({...own, localOnly: 2})).toBe(
      'Deletes 2 Turns only you have. Its files go back to the archived Snapshots, and its title and Collection to the archived ones.'
    )
  })

  it('says what a Tree whose Turns match lacks, and what Use archived brings back', () => {
    const gone = {...own, missing: 'files' as const}
    const linked = {...gone, keepsLinkedFolder: true}

    expect(keepMineLine(gone)).toBe('Leaves your Tree without its files.')
    expect(archivedChoiceLine(gone)).toBe(
      'Brings back its files, which are missing on this computer. Its title and Collection go back to the archived ones.'
    )
    expect(keepMineLine(linked)).toBe('Leaves your Tree as it is.')
    expect(archivedChoiceLine(linked)).toBe(
      'Brings back the earlier versions of its files. None of yours are deleted.'
    )
  })

  it('speaks of Attachments, not files, when only those are missing', () => {
    const gone = {...own, missing: 'attachments' as const}
    const linked = {...gone, keepsLinkedFolder: true}

    for (const tree of [gone, linked]) {
      expect(keepMineLine(tree)).toBe(
        'Leaves your Tree without some of its Attachments.'
      )
    }

    expect(archivedChoiceLine(gone)).toBe(
      'Brings back its Attachments, which are missing on this computer. Its files go back to the archived Snapshots, and its title and Collection to the archived ones.'
    )
    expect(archivedChoiceLine(linked)).toBe(
      'Brings back its Attachments, which are missing on this computer. None of yours are deleted.'
    )
  })
})

describe('nothing to restore', () => {
  const none = {useArchived: [], useSettings: false}

  it('says so when every Tree is already here and the Archive holds no Settings', () => {
    expect(nothingToRestoreLine(EVERYTHING_HERE, none)).toBe(
      'Every Tree in this Archive is already here, so there’s nothing to restore.'
    )
  })

  it('offers the Settings when every Tree is already here', () => {
    expect(
      nothingToRestoreLine({...EVERYTHING_HERE, hasSettings: true}, none)
    ).toBe(
      'Every Tree in this Archive is already here. To restore its Settings, check Also use the Settings from this archive.'
    )
  })

  it('offers Use archived while every differing Tree keeps yours', () => {
    expect(nothingToRestoreLine(DIFFERENT, none)).toBe(
      'Nothing to restore yet: you’re keeping every Tree as yours. Choose Use archived for one to restore it.'
    )
  })

  it('offers Use archived and the Settings while neither is chosen', () => {
    expect(nothingToRestoreLine({...DIFFERENT, hasSettings: true}, none)).toBe(
      'Nothing to restore yet: you’re keeping every Tree as yours. Choose Use archived for one, or check Also use the Settings from this archive.'
    )
  })

  it('says nothing once a Tree is added, replaced, or the Settings are used', () => {
    const added = {
      ...EVERYTHING_HERE,
      added: [{treeId: LISBON, title: null, turns: 2}],
    }

    expect(nothingToRestoreLine(added, none)).toBeNull()
    expect(
      nothingToRestoreLine(DIFFERENT, {
        useArchived: [LISBON],
        useSettings: false,
      })
    ).toBeNull()
    expect(
      nothingToRestoreLine(
        {...EVERYTHING_HERE, hasSettings: true},
        {useArchived: [], useSettings: true}
      )
    ).toBeNull()
  })
})

it('says how much space a Restore needs and how much is free', () => {
  expect(restoreSpaceLine(40 * MIB, 100 * GIB)).toBe(
    'Needs 40 MiB of space; 100 GiB is free.'
  )
})

it('says when the Archive was made, in local time', () => {
  vi.stubEnv('TZ', 'Pacific/Kiritimati')

  expect(archivedOnLine('2026-12-13T12:00:00.000Z')).toBe(
    'Archived December 14, 2026'
  )
})

describe('once restored', () => {
  it('counts the Trees restored', () => {
    expect(restoredLine(1, false)).toBe('Restored 1 Tree.')
    expect(restoredLine(3, false)).toBe('Restored 3 Trees.')
  })

  it('says the Settings were restored too', () => {
    expect(restoredLine(2, true)).toBe('Restored 2 Trees and the Settings.')
  })

  it('says only the Settings were restored when no Tree was', () => {
    expect(restoredLine(0, true)).toBe('Restored the Settings.')
  })
})

describe('a dropped Archive main can’t take', () => {
  it('says to save it to a folder first when it has no path on this computer', () => {
    expect(
      droppedFileRefusal({
        code: 'no-path',
        message: 'The dropped file has no path.',
      })
    ).toBe(
      'This Archive can’t be opened from where it was dragged. Save it to a folder on this computer, then drop it again.'
    )
  })

  it('passes main’s words on for any other refusal', () => {
    expect(
      droppedFileRefusal({
        code: 'untrusted-sender',
        message: 'Not from this window.',
      })
    ).toBe('Not from this window.')
  })
})
