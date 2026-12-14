import type {RestoreState} from '../restore/machine'
import type {Restore} from '../restore/use-restore'
import type {ApprovalGrant, PermissionMode} from '@uz/contract/permissions'

import {GrantText, OwnMode} from '#modules/permissions/main'
import {Checkbox} from '#shadcn/ui/checkbox'
import {Label} from '#shadcn/ui/label'
import {useId} from 'react'

import {
  grantsRestored,
  narrowedHere,
  widerRestored,
} from '../restore-permissions'
import {
  archivedTreeName,
  ownModeLine,
  switchHereLine,
  switchHereTitle,
} from '../restore-words'
import {PreviewGroup} from './PreviewGroup'

type Shown = Extract<RestoreState, {preview: unknown}>

interface PermissionsProps {
  state: Shown
  restore: Restore
}

interface Box {
  label: string
  checked: boolean
  disabled: boolean
  onChange: (checked: boolean) => void
}

function LabeledBox({label, checked, disabled, onChange}: Box) {
  const id = useId()

  return (
    <div className="flex items-center gap-2">
      <Checkbox
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
      />
      <Label htmlFor={id} className="font-normal">
        {label}
      </Label>
    </div>
  )
}

interface RestoredTree {
  treeId: string
  title: string | null
  /** Only when the global mode doesn't cover it. */
  wideMode: PermissionMode | null
  grants: ApprovalGrant[]
}

function restoredTrees(state: Shown): RestoredTree[] {
  const wide = new Map(
    widerRestored(state.preview, state).map(tree => [
      tree.treeId,
      tree.permissionMode,
    ])
  )

  const granted = new Map(
    grantsRestored(state.preview, state).map(tree => [tree.treeId, tree.grants])
  )

  return state.preview.archivedPermissions.flatMap(({treeId, title}) =>
    wide.has(treeId) || granted.has(treeId)
      ? [
          {
            treeId,
            title,
            wideMode: wide.get(treeId) ?? null,
            grants: granted.get(treeId) ?? [],
          },
        ]
      : []
  )
}

/**
 * Restored Trees whose own mode the global mode doesn't cover, or that hold
 * "Always allow in this Tree" grants: each is dropped unless kept (ADR 0023).
 */
export function RestoredPermissions({state, restore}: PermissionsProps) {
  const trees = restoredTrees(state)

  if (trees.length === 0) return null

  const disabled = state.status !== 'choosing'

  return (
    <PreviewGroup title="Permissions">
      {trees.map(tree => {
        const name = archivedTreeName(tree.title)

        return (
          <section
            key={tree.treeId}
            aria-label={name}
            className="flex flex-col gap-2 rounded-lg border p-3 text-sm"
          >
            <p aria-hidden className="font-medium">
              {name}
            </p>
            {tree.wideMode !== null && (
              <div className="flex items-center justify-between gap-3">
                <p>{ownModeLine(tree.wideMode)}</p>
                <LabeledBox
                  label="Keep it"
                  checked={state.keepOwnModes.includes(tree.treeId)}
                  disabled={disabled}
                  onChange={keep => restore.keepOwnMode(tree.treeId, keep)}
                />
              </div>
            )}
            {tree.grants.length > 0 && (
              <div className="flex flex-col gap-2">
                <p>Always allowed in this Tree:</p>
                <ul className="flex list-disc flex-col gap-1 pl-5">
                  {tree.grants.map(grant => (
                    <li key={JSON.stringify(grant)}>
                      <GrantText grant={grant} />
                    </li>
                  ))}
                </ul>
                <LabeledBox
                  label="Keep them"
                  checked={state.keepGrants.includes(tree.treeId)}
                  disabled={disabled}
                  onChange={keep => restore.keepGrants(tree.treeId, keep)}
                />
              </div>
            )}
          </section>
        )
      })}
    </PreviewGroup>
  )
}

/**
 * The Trees here the archive's narrower global mode would leave wider, as the
 * narrowing prompt lists them: every box ticked.
 */
export function NarrowedHere({state, restore}: PermissionsProps) {
  const trees = narrowedHere(state.preview, state)
  const mode = state.preview.permissionMode.archived

  if (trees.length === 0 || mode === null) return null

  return (
    <PreviewGroup title={switchHereTitle(mode)}>
      <p className="text-sm text-muted-foreground">{switchHereLine(mode)}</p>
      <ul className="flex flex-col gap-2">
        {trees.map(tree => (
          <li key={tree.treeId}>
            <HereBox
              tree={tree}
              checked={!state.keepHere.includes(tree.treeId)}
              disabled={state.status !== 'choosing'}
              onChange={switched => restore.switchHere(tree.treeId, switched)}
            />
          </li>
        ))}
      </ul>
    </PreviewGroup>
  )
}

interface HereBoxProps {
  tree: {title: string | null; permissionMode: PermissionMode}
  checked: boolean
  disabled: boolean
  onChange: (checked: boolean) => void
}

function HereBox({tree, checked, disabled, onChange}: HereBoxProps) {
  const id = useId()

  return (
    <div className="flex items-center gap-2">
      <Checkbox
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
      />
      <Label htmlFor={id} className="font-normal">
        <span className="truncate">{archivedTreeName(tree.title)}</span>
        <OwnMode mode={tree.permissionMode} />
      </Label>
    </div>
  )
}
