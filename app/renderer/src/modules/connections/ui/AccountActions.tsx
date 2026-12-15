import type {ProviderId} from '@uz/contract/providers'
import type {ReactNode} from 'react'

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
import {PROVIDER_NAMES} from '@uz/contract/providers'
import {useId} from 'react'

import {
  removeDescription,
  removeWords,
  signOutDescription,
  signOutWords,
} from '../account-words'
import {useRemoveProvider} from '../remove-provider/use-remove-provider'
import {useSignOut} from '../sign-out/use-sign-out'

interface AccountActionsProps {
  provider: ProviderId
  signOut: boolean
  remove: boolean
}

export function AccountActions({
  provider,
  signOut,
  remove,
}: AccountActionsProps) {
  if (!signOut && !remove) return null

  return (
    <div className="flex flex-col gap-3">
      {signOut && <SignOut provider={provider} />}
      {remove && <Remove provider={provider} />}
    </div>
  )
}

function ActionRow({
  description,
  children,
}: {
  description: string
  children: (describedBy: string) => ReactNode
}) {
  const id = useId()

  return (
    <div className="flex items-center justify-between gap-4">
      <p id={id} className="text-sm text-muted-foreground">
        {description}
      </p>
      {children(id)}
    </div>
  )
}

function SignOut({provider}: {provider: ProviderId}) {
  const signOut = useSignOut(provider)
  const {asking} = signOut

  return (
    <div className="flex flex-col gap-1">
      <ActionRow description={signOutDescription(provider)}>
        {describedBy => (
          <Button
            variant="outline"
            size="sm"
            aria-describedby={describedBy}
            disabled={signOut.busy}
            onClick={signOut.press}
          >
            Sign out
          </Button>
        )}
      </ActionRow>
      {signOut.error !== null && (
        <p role="alert" className="text-sm text-destructive">
          {signOut.error}
        </p>
      )}
      <AlertDialog
        open={asking !== null}
        onOpenChange={next => {
          if (!next) signOut.cancel()
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {signOutWords(provider, asking ?? 0).title}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {asking !== null && signOutWords(provider, asking).running}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={signOut.confirm}>
              Sign out
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

function Remove({provider}: {provider: ProviderId}) {
  const {open, dialog} = useRemoveProvider(provider)
  const words = removeWords(provider, dialog.count)

  return (
    <>
      <ActionRow description={removeDescription(provider)}>
        {describedBy => (
          <Button
            variant="outline"
            size="sm"
            aria-describedby={describedBy}
            className="text-destructive"
            onClick={open}
          >
            Remove {PROVIDER_NAMES[provider]}…
          </Button>
        )}
      </ActionRow>
      <AlertDialog
        open={dialog.open}
        onOpenChange={next => {
          if (!next) dialog.onCancel()
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>{words.title}</AlertDialogTitle>
            <AlertDialogDescription className="flex flex-col gap-2">
              {words.running !== null && <span>{words.running}</span>}
              <span>{words.description}</span>
            </AlertDialogDescription>
          </AlertDialogHeader>
          {dialog.error !== null && (
            <p role="alert" className="text-sm text-destructive">
              {dialog.error}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={dialog.removing}
              onClick={dialog.onConfirm}
            >
              {words.confirm}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
