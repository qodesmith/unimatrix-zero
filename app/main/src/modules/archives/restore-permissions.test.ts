import type {ArchiveComputer} from '#modules/test-archives/main'
import type {RestoreRequest} from '@uz/contract/archives'
import type {ApprovalGrant, PermissionMode} from '@uz/contract/permissions'

import {archiveComputer} from '#modules/test-archives/main'
import {saveGrants} from '#modules/trees/main'
import {describe, expect, it} from 'vitest'

type Choices = Omit<RestoreRequest, 'archiveId'>

const GRANTS: ApprovalGrant[] = [
  {kind: 'command', command: 'npm test'},
  {kind: 'host', host: 'example.com'},
]

function ownTree(
  computer: ArchiveComputer,
  title: string,
  mode: PermissionMode | null,
  grants: ApprovalGrant[] = []
) {
  const treeId = computer.newTree(title)
  computer.trees.setPermissionMode(treeId, mode)
  saveGrants(computer.db, treeId, grants)

  return treeId
}

function permissionsOf(computer: ArchiveComputer, treeId: string) {
  const tree = computer.trees.get(treeId)

  return {permissionMode: tree?.permissionMode, grants: tree?.grants}
}

async function deleteTree(computer: ArchiveComputer, treeId: string) {
  computer.storage.deleting({kind: 'trees', treeIds: [treeId]}, () =>
    computer.trees.delete(treeId)
  )
  await computer.storage.settled()
}

async function restoring(
  computer: ArchiveComputer,
  file: string,
  choices: Partial<Choices> = {}
) {
  const restore = computer.restoring()
  const preview = await restore.open(computer.drop(file))

  await restore.restore({
    archiveId: preview.archiveId,
    useArchived: [],
    useSettings: false,
    keepOwnModes: [],
    keepGrants: [],
    switchToGlobal: [],
    ...choices,
  })

  return preview
}

describe('a Tree’s own Permission mode and grants', () => {
  it('round-trip through an Archive of one Tree, the preview listing them', async () => {
    const computer = archiveComputer()
    const treeId = ownTree(computer, 'Edits', 'auto-accept-edits', GRANTS)
    const file = await computer.archive({kind: 'tree', treeId})
    await deleteTree(computer, treeId)

    const preview = await restoring(computer, file, {keepGrants: [treeId]})

    expect(preview.archivedPermissions).toEqual([
      {
        treeId,
        title: 'Edits',
        permissionMode: 'auto-accept-edits',
        grants: GRANTS,
      },
    ])
    expect(permissionsOf(computer, treeId)).toEqual({
      permissionMode: 'auto-accept-edits',
      grants: GRANTS,
    })
  })

  it('are in an Archive of everything for every Tree', async () => {
    const mine = archiveComputer()
    const auto = ownTree(mine, 'Auto', 'auto')
    const granted = ownTree(mine, 'Granted', null, GRANTS)
    ownTree(mine, 'Plain', null)
    const file = await mine.archive({kind: 'everything'})

    const other = archiveComputer()
    const preview = await other.restoring().open(other.drop(file))

    expect(preview.archivedPermissions).toEqual([
      {treeId: granted, title: 'Granted', permissionMode: null, grants: GRANTS},
      {treeId: auto, title: 'Auto', permissionMode: 'auto', grants: []},
    ])
  })

  it('under a narrower global mode, drop the Tree’s own mode unless kept', async () => {
    const computer = archiveComputer()
    const treeId = ownTree(computer, 'Edits', 'auto-accept-edits')
    const file = await computer.archive({kind: 'tree', treeId})
    computer.settings.update({permissionMode: 'supervised'})

    await deleteTree(computer, treeId)
    await restoring(computer, file)
    expect(permissionsOf(computer, treeId).permissionMode).toBeNull()

    await deleteTree(computer, treeId)
    await restoring(computer, file, {keepOwnModes: [treeId]})
    expect(permissionsOf(computer, treeId).permissionMode).toBe(
      'auto-accept-edits'
    )
  })

  it('keep an own mode the global mode covers without asking', async () => {
    const computer = archiveComputer()
    const treeId = ownTree(computer, 'Careful', 'supervised')
    const file = await computer.archive({kind: 'tree', treeId})
    computer.settings.update({permissionMode: 'auto'})
    await deleteTree(computer, treeId)

    await restoring(computer, file)

    expect(permissionsOf(computer, treeId).permissionMode).toBe('supervised')
  })

  it('drop the grants unless kept', async () => {
    const computer = archiveComputer()
    const treeId = ownTree(computer, 'Granted', null, GRANTS)
    const file = await computer.archive({kind: 'tree', treeId})
    await deleteTree(computer, treeId)

    await restoring(computer, file)

    expect(permissionsOf(computer, treeId)).toEqual({
      permissionMode: null,
      grants: [],
    })
  })

  it('compare against the archive’s global mode when its Settings are used', async () => {
    const mine = archiveComputer()
    const treeId = ownTree(mine, 'Wide', 'full-access')
    const file = await mine.archive({kind: 'everything'})
    const other = archiveComputer()
    other.settings.update({permissionMode: 'supervised'})

    const preview = await restoring(other, file, {useSettings: true})

    expect(preview.globalMode).toEqual({
      here: 'supervised',
      archived: 'full-access',
    })
    expect(other.settings.read().permissionMode).toBe('full-access')
    expect(permissionsOf(other, treeId).permissionMode).toBe('full-access')
  })

  it('compare against this computer’s global mode when its Settings aren’t used', async () => {
    const mine = archiveComputer()
    const treeId = ownTree(mine, 'Wide', 'full-access')
    const file = await mine.archive({kind: 'everything'})
    const other = archiveComputer()
    other.settings.update({permissionMode: 'supervised'})

    await restoring(other, file)

    expect(permissionsOf(other, treeId).permissionMode).toBeNull()
  })
})

describe('the Trees here with their own mode', () => {
  it('are in the preview, and switch to the archive’s narrower global mode when the user leaves them ticked', async () => {
    const mine = archiveComputer()
    mine.settings.update({permissionMode: 'supervised'})
    const file = await mine.archive({kind: 'everything'})
    const other = archiveComputer()
    const wide = ownTree(other, 'Wide', 'full-access')
    const kept = ownTree(other, 'Kept', 'auto')

    const preview = await restoring(other, file, {
      useSettings: true,
      switchToGlobal: [wide],
    })

    expect(preview.globalMode).toEqual({
      here: 'full-access',
      archived: 'supervised',
    })
    expect(preview.ownModesHere).toEqual([
      {treeId: wide, title: 'Wide', permissionMode: 'full-access'},
      {treeId: kept, title: 'Kept', permissionMode: 'auto'},
    ])
    expect(permissionsOf(other, wide).permissionMode).toBeNull()
    expect(permissionsOf(other, kept).permissionMode).toBe('auto')
    expect(other.events).toContainEqual(
      expect.objectContaining({
        type: 'TREE_CHANGED',
        tree: expect.objectContaining({id: wide, permissionMode: null}),
      })
    )
  })

  it('keep their own mode when the archive’s Settings aren’t used', async () => {
    const mine = archiveComputer()
    mine.settings.update({permissionMode: 'supervised'})
    const file = await mine.archive({kind: 'everything'})
    const other = archiveComputer()
    const wide = ownTree(other, 'Wide', 'full-access')

    await restoring(other, file, {switchToGlobal: [wide]})

    expect(permissionsOf(other, wide).permissionMode).toBe('full-access')
  })

  it('keep a mode the archive’s global mode covers, even when the request names them', async () => {
    const mine = archiveComputer()
    mine.settings.update({permissionMode: 'full-access'})
    const file = await mine.archive({kind: 'everything'})
    const other = archiveComputer()
    other.settings.update({permissionMode: 'supervised'})
    const careful = ownTree(other, 'Careful', 'supervised')

    await restoring(other, file, {useSettings: true, switchToGlobal: [careful]})

    expect(permissionsOf(other, careful).permissionMode).toBe('supervised')
  })
})
