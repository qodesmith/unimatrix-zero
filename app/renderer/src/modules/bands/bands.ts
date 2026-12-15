import type {ProviderId, ProviderStatus} from '@uz/contract/providers'

/** A problem that affects the whole app or a whole Provider. */
export type Band =
  | {kind: 'offline'}
  | {kind: 'signed-out'; provider: ProviderId}
  | {kind: 'restarting'; provider: ProviderId}

const PROVIDER_BANDS = ['signed-out', 'restarting'] as const satisfies (
  | Band['kind']
  | ProviderStatus['status']
)[]

/**
 * Worst first, and only the worst shows: offline stops every Provider, a
 * sign-in waits on the user, and a restart passes by itself.
 */
export function bandOf(
  online: boolean,
  statuses: ProviderStatus[]
): Band | null {
  if (!online) return {kind: 'offline'}

  for (const kind of PROVIDER_BANDS) {
    const hit = statuses.find(status => status.status === kind)

    if (hit) return {kind, provider: hit.provider}
  }

  return null
}
