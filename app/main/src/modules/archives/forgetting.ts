import type {ArchivedSession} from './format'
import type {HostCommand} from '@uz/contract/host'
import type {ProviderId} from '@uz/contract/providers'

type ForgetCommand = Extract<HostCommand, {type: 'session.forget'}>

interface ForgettingDeps {
  ready: (provider: ProviderId) => boolean
  send: (provider: ProviderId, command: ForgetCommand) => void
  vendorProgramFor: (provider: ProviderId) => ForgetCommand['vendorProgram']
}

/**
 * Tells each Provider's host to drop its own copy of the sessions a Restore
 * replaced. A host that isn't up yet hears it as soon as it is, before it
 * resumes any of them from a stale copy on disk.
 */
export function createForgetting({
  ready,
  send,
  vendorProgramFor,
}: ForgettingDeps) {
  const waiting = new Map<ProviderId, Set<string>>()

  function flush(provider: ProviderId) {
    const sessionIds = [...(waiting.get(provider) ?? [])]

    if (sessionIds.length === 0 || !ready(provider)) return

    send(provider, {
      type: 'session.forget',
      sessionIds,
      vendorProgram: vendorProgramFor(provider),
    })
    waiting.delete(provider)
  }

  return {
    forget(sessions: ArchivedSession[]) {
      for (const {provider, sessionId} of sessions) {
        waiting.set(
          provider,
          (waiting.get(provider) ?? new Set()).add(sessionId)
        )
      }

      for (const provider of waiting.keys()) flush(provider)
    },

    hostReady: flush,
  }
}
