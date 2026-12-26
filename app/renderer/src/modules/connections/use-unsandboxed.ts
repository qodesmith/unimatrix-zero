import type {
  ProviderId,
  ProviderStatus,
  SandboxAvailability,
} from '@uz/contract/providers'

import {useConnectionsState} from './use-connections'

export interface Unsandboxed {
  provider: ProviderId
  reason: Extract<SandboxAvailability, {available: false}>['reason']
}

export function unsandboxed(statuses: readonly ProviderStatus[]) {
  return statuses.flatMap(({provider, sandbox}): Unsandboxed[] =>
    sandbox?.available === false ? [{provider, reason: sandbox.reason}] : []
  )
}

function sameUnsandboxed(a: readonly Unsandboxed[], b: readonly Unsandboxed[]) {
  return (
    a.length === b.length &&
    a.every(
      ({provider, reason}, at) =>
        b[at]?.provider === provider && b[at].reason === reason
    )
  )
}

export function useUnsandboxed(): Unsandboxed[] {
  return useConnectionsState(
    state => unsandboxed(state.statuses),
    sameUnsandboxed
  )
}
