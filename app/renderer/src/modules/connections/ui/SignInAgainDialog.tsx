import type {ProviderId} from '@uz/contract/providers'

import {Button} from '#shadcn/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#shadcn/ui/dialog'
import {useSelector} from '@tanstack/react-store'
import {PROVIDER_NAMES} from '@uz/contract/providers'

import {cardOf, waitingFor} from '../cards'
import {useSignInAgainStore} from '../sign-in-again'
import {useConnections} from '../use-connections'
import {Connect} from './ProviderCard'

function SignInAgain({provider}: {provider: ProviderId}) {
  const connections = useConnections()
  const card = cardOf(connections.state, provider)
  const name = PROVIDER_NAMES[provider]

  function close() {
    if (card.kind === 'connecting') void connections.cancel(provider)

    connections.closeSignInAgain()
  }

  return (
    <Dialog
      open
      onOpenChange={open => {
        if (!open) close()
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Sign in to {name} again</DialogTitle>
          <DialogDescription>
            Sign-ins expire every few weeks. Nothing in your Trees is lost, and
            signing in as another account carries them on with it.
          </DialogDescription>
        </DialogHeader>
        {card.kind === 'connected' ? (
          <>
            <p role="status" className="text-sm">
              Signed in as {card.account.email} · {name} {card.account.plan}
            </p>
            <DialogFooter>
              <Button onClick={close}>Done</Button>
            </DialogFooter>
          </>
        ) : (
          <Connect
            provider={provider}
            card={card}
            waitingFor={waitingFor(connections.state, provider)}
            connect={() => void connections.connect(provider)}
            cancel={() => void connections.cancel(provider)}
            openPage={() => void connections.openPage(provider)}
            submitCode={code => void connections.submitCode(provider, code)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

/** Opened by `signInAgain`, from a band or the Model picker. */
export function SignInAgainDialog() {
  const provider = useSelector(useSignInAgainStore(), current => current)

  return provider && <SignInAgain key={provider} provider={provider} />
}
