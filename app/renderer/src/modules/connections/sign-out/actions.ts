import type {SignOutEvent} from './machine'
import type {CommandOutcome} from '@uz/contract/commands'

interface SignOutNowInput {
  signOut: () => Promise<CommandOutcome<'provider.sign-out'>>
  send: (event: SignOutEvent) => void
}

interface CountInput extends SignOutNowInput {
  count: () => Promise<CommandOutcome<'provider.running-replies'>>
}

export async function signOutNow({signOut, send}: SignOutNowInput) {
  const outcome = await signOut()

  send(
    outcome.ok
      ? {type: 'signedOut'}
      : {type: 'refused', error: outcome.error.message}
  )
}

/** With no Reply running, the machine signs out without asking. */
export async function countThenSignOut({count, signOut, send}: CountInput) {
  const counted = await count()

  if (!counted.ok) {
    send({type: 'refused', error: counted.error.message})

    return
  }

  send({type: 'counted', count: counted.value.count})

  if (counted.value.count === 0) await signOutNow({signOut, send})
}
