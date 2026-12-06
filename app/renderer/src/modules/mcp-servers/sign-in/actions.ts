import type {SignInEvent} from './machine'
import type {CommandOutcome} from '@uz/contract/commands'

interface SignInInput {
  run: () => Promise<CommandOutcome<'mcp-server.sign-in'>>
  send: (event: SignInEvent) => void
}

/** Main answers once the user has signed in on the page, or given up. */
export async function signIn({run, send}: SignInInput) {
  const outcome = await run()

  send(
    outcome.ok
      ? {type: 'finished'}
      : {type: 'refused', error: outcome.error.message}
  )
}

interface CancelSignInInput {
  run: () => Promise<CommandOutcome<'mcp-server.cancel-sign-in'>>
  send: (event: SignInEvent) => void
}

export async function cancelSignIn({run, send}: CancelSignInInput) {
  send({type: 'canceled'})
  await run()
}
