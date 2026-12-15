import type {ProviderId, ProviderStatus} from '@uz/contract/providers'

import {PROVIDER_NAMES} from '@uz/contract/providers'

export type Band =
  | {kind: 'offline'}
  | {kind: 'signed-out'; provider: ProviderId}
  | {kind: 'restarting'; provider: ProviderId}

const PROVIDER_BANDS = ['signed-out', 'restarting'] as const satisfies Extract<
  Band['kind'],
  ProviderStatus['status']
>[]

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

interface Words {
  headline: string
  detail: string
  /** Only a sign-in waits on the user; the others pass by themselves. */
  warns: boolean
}

export function wordsOf(band: Band): Words {
  switch (band.kind) {
    case 'offline':
      return {
        headline: 'You’re offline.',
        detail:
          'Sending waits for the connection. Browsing, search, Exports and Archives still work.',
        warns: false,
      }
    case 'signed-out':
      return {
        headline: `${PROVIDER_NAMES[band.provider]} needs you to sign in again.`,
        detail: 'Sign-ins expire every few weeks. Nothing is lost.',
        warns: true,
      }
    case 'restarting':
      return {
        headline: `${PROVIDER_NAMES[band.provider]} stopped unexpectedly and is starting again.`,
        detail: 'Sending waits until it’s ready.',
        warns: false,
      }
    default:
      throw new Error('Unknown band.')
  }
}
