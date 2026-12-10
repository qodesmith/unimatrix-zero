import type {
  ProviderId,
  ProviderStatus,
  SandboxAvailability,
} from '@uz/contract/providers'

import {useSelector} from '@tanstack/react-store'

import {useConnectionsStore} from './use-connections'

export interface Unsandboxed {
  provider: ProviderId
  reason: Extract<SandboxAvailability, {available: false}>['reason']
}

/** Each connected Provider whose host found its Sandbox can't run here. */
export function unsandboxed(statuses: readonly ProviderStatus[]) {
  return statuses.flatMap(({provider, sandbox}): Unsandboxed[] =>
    sandbox?.available === false ? [{provider, reason: sandbox.reason}] : []
  )
}

export function useUnsandboxed(): Unsandboxed[] {
  return unsandboxed(
    useSelector(useConnectionsStore(), state => state.statuses)
  )
}
