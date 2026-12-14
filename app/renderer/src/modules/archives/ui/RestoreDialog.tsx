import type {RestoreState} from '../restore/machine'
import type {Restore} from '../restore/use-restore'
import type {RestorePreview} from '@uz/contract/archives'

import {Refusal} from '#modules/bridge/main'
import {Alert, AlertDescription} from '#shadcn/ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '#shadcn/ui/alert-dialog'
import {Button} from '#shadcn/ui/button'
import {Checkbox} from '#shadcn/ui/checkbox'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#shadcn/ui/dialog'
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldTitle,
} from '#shadcn/ui/field'
import {Label} from '#shadcn/ui/label'
import {RadioGroup, RadioGroupItem} from '#shadcn/ui/radio-group'
import {Spinner} from '#shadcn/ui/spinner'
import {Table, TableBody, TableCell, TableRow} from '#shadcn/ui/table'
import {archiveFits, restoreNotEnoughSpace} from '@uz/contract/archives'
import {useId} from 'react'

import {settingsWiden} from '../restore-permissions'
import {
  USE_SETTINGS_LABEL,
  archivedChoiceLine,
  archivedOnLine,
  archivedTreeName,
  deleteTitle,
  keepMineLine,
  nothingToRestoreLine,
  restoreSpaceLine,
  settingsModeLine,
  turnCount,
} from '../restore-words'
import {changesAnything, turnsDeleted} from '../restore/machine'
import {PreviewGroup} from './PreviewGroup'
import {NarrowedHere, RestoredPermissions} from './RestorePermissions'

type Shown = Extract<
  RestoreState,
  {status: 'choosing' | 'confirming' | 'restoring'}
>

const FROM_AN_ARCHIVE = 'Restore from an Archive'

export function RestoreDialog({restore}: {restore: Restore}) {
  const {state} = restore

  return (
    <>
      <Dialog
        open={state.status !== 'closed'}
        onOpenChange={next => {
          if (!next) restore.dismiss()
        }}
      >
        <DialogContent
          className="flex max-h-[85vh] flex-col sm:max-w-lg"
          showCloseButton={state.status !== 'restoring'}
        >
          <RestoreBody restore={restore} />
        </DialogContent>
      </Dialog>
      <DeleteConfirmation restore={restore} />
    </>
  )
}

function RestoreBody({restore}: {restore: Restore}) {
  const {state} = restore

  switch (state.status) {
    case 'closed':
      return null
    case 'opening':
      return (
        <>
          <DialogHeader>
            <DialogTitle>{FROM_AN_ARCHIVE}</DialogTitle>
          </DialogHeader>
          <p role="status" className="flex items-center gap-2 text-sm">
            <Spinner aria-hidden />
            Reading the Archive…
          </p>
        </>
      )
    case 'refused':
      return (
        <>
          <DialogHeader>
            <DialogTitle>{FROM_AN_ARCHIVE}</DialogTitle>
          </DialogHeader>
          <Refusal error={state.error} />
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>
              Close
            </DialogClose>
          </DialogFooter>
        </>
      )
    case 'choosing':
    case 'confirming':
    case 'restoring':
      return <Preview state={state} restore={restore} />
    default:
      throw new Error('Unknown restore state.')
  }
}

function Preview({state, restore}: {state: Shown; restore: Restore}) {
  const {preview} = state
  const fits = archiveFits(preview.needed, preview.free)
  const nothing = nothingToRestoreLine(preview, state)
  const restoring = state.status === 'restoring'

  return (
    <>
      <DialogHeader>
        <DialogTitle>{`Restore “${preview.name}”`}</DialogTitle>
        <DialogDescription>
          {archivedOnLine(preview.createdAt)}
        </DialogDescription>
      </DialogHeader>
      <div className="-mx-1 flex min-h-0 flex-col gap-4 overflow-y-auto px-1">
        <Added preview={preview} />
        <Different state={state} restore={restore} />
        <Skipped preview={preview} />
        <RestoredPermissions state={state} restore={restore} />
        {preview.hasSettings && <UseSettings state={state} restore={restore} />}
      </div>
      <p className="text-sm text-muted-foreground">
        {restoreSpaceLine(preview.needed, preview.free)}
      </p>
      {!fits && (
        <Alert variant="destructive">
          <AlertDescription>
            {restoreNotEnoughSpace(preview.needed, preview.free)}
          </AlertDescription>
        </Alert>
      )}
      {fits && nothing !== null && <p className="text-sm">{nothing}</p>}
      <Refusal error={state.status === 'choosing' ? state.error : null} />
      <DialogFooter>
        <Button
          disabled={restoring || !fits || !changesAnything(preview, state)}
          onClick={restore.pressRestore}
        >
          {restoring ? 'Restoring…' : 'Restore'}
        </Button>
      </DialogFooter>
    </>
  )
}

function Added({preview}: {preview: RestorePreview}) {
  if (preview.added.length === 0) return null

  return (
    <PreviewGroup title="Will be added">
      <Table>
        <TableBody>
          {preview.added.map(tree => (
            <TableRow key={tree.treeId}>
              <TableCell>{archivedTreeName(tree.title)}</TableCell>
              <TableCell className="text-right text-muted-foreground tabular-nums">
                {turnCount(tree.turns)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </PreviewGroup>
  )
}

function Different({state, restore}: {state: Shown; restore: Restore}) {
  const {different} = state.preview

  if (different.length === 0) return null

  return (
    <PreviewGroup title="Different from yours">
      {different.map(tree => (
        <TreeChoice
          key={tree.treeId}
          tree={tree}
          useArchived={state.useArchived.includes(tree.treeId)}
          disabled={state.status !== 'choosing'}
          onChange={next => restore.choose(tree.treeId, next)}
        />
      ))}
    </PreviewGroup>
  )
}

interface TreeChoiceProps {
  tree: RestorePreview['different'][number]
  useArchived: boolean
  disabled: boolean
  onChange: (useArchived: boolean) => void
}

function TreeChoice({tree, useArchived, disabled, onChange}: TreeChoiceProps) {
  const id = useId()
  const name = archivedTreeName(tree.title)

  const options = [
    {
      value: 'mine',
      title: 'Keep mine',
      description: keepMineLine(tree.archivedOnly),
    },
    {
      value: 'archived',
      title: 'Use archived',
      description: archivedChoiceLine(tree),
    },
  ] as const

  return (
    <div className="flex flex-col gap-2 rounded-lg border p-3">
      <p aria-hidden className="text-sm font-medium">
        {name}
      </p>
      <RadioGroup
        aria-label={name}
        value={useArchived ? 'archived' : 'mine'}
        disabled={disabled}
        onValueChange={(next: 'mine' | 'archived') =>
          onChange(next === 'archived')
        }
      >
        {options.map(({value, title, description}) => (
          <FieldLabel key={value} htmlFor={`${id}-${value}`}>
            <Field orientation="horizontal">
              <RadioGroupItem value={value} id={`${id}-${value}`} />
              <FieldContent>
                <FieldTitle>{title}</FieldTitle>
                <FieldDescription>{description}</FieldDescription>
              </FieldContent>
            </Field>
          </FieldLabel>
        ))}
      </RadioGroup>
    </div>
  )
}

function Skipped({preview}: {preview: RestorePreview}) {
  if (preview.same.length === 0) return null

  return (
    <PreviewGroup title="Already here, skipped">
      <ul className="flex flex-col gap-1 text-sm text-muted-foreground">
        {preview.same.map(tree => (
          <li key={tree.treeId}>{archivedTreeName(tree.title)}</li>
        ))}
      </ul>
    </PreviewGroup>
  )
}

function UseSettings({state, restore}: {state: Shown; restore: Restore}) {
  const id = useId()
  const {permissionMode} = state.preview
  const {archived} = permissionMode
  const widens = archived !== null && settingsWiden(state.preview)

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start gap-2">
        <Checkbox
          id={id}
          aria-describedby={widens ? `${id}-mode` : undefined}
          checked={state.useSettings}
          disabled={state.status !== 'choosing'}
          onCheckedChange={restore.chooseSettings}
        />
        <div className="flex flex-col gap-1">
          <Label htmlFor={id} className="font-normal">
            {USE_SETTINGS_LABEL}
          </Label>
          {widens && (
            <p id={`${id}-mode`} className="text-sm text-muted-foreground">
              {settingsModeLine({...permissionMode, archived})}
            </p>
          )}
        </div>
      </div>
      <NarrowedHere state={state} restore={restore} />
    </div>
  )
}

function DeleteConfirmation({restore}: {restore: Restore}) {
  const {state} = restore
  const confirming = state.status === 'confirming'
  const turns = confirming ? turnsDeleted(state.preview, state.useArchived) : 0

  return (
    <AlertDialog
      open={confirming}
      onOpenChange={next => {
        if (!next) restore.cancelDelete()
      }}
    >
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle>{deleteTitle(turns)}</AlertDialogTitle>
          <AlertDialogDescription>This can’t be undone.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={restore.confirmDelete}
          >
            Delete
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
