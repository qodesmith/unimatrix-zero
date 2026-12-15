import type {DiskState} from './disk-store'
import type {ProviderId, ProviderStatus} from '@uz/contract/providers'

import {PROVIDER_NAMES} from '@uz/contract/providers'
import {formatSize} from '@uz/contract/sizes'

export type Band =
  | {kind: 'offline'}
  | {kind: 'signed-out'; provider: ProviderId}
  | {kind: 'critical-disk'; free: number}
  | {kind: 'restarting'; provider: ProviderId}
  | {kind: 'low-disk'; free: number}

function providerBand(
  statuses: ProviderStatus[],
  kind: Extract<Band['kind'], ProviderStatus['status']>
): Band | null {
  const hit = statuses.find(status => status.status === kind)

  return hit ? {kind, provider: hit.provider} : null
}

function diskBand({space, lowDismissed}: DiskState): Band | null {
  switch (space.level) {
    case 'ok':
      return null
    case 'low':
      return lowDismissed ? null : {kind: 'low-disk', free: space.free}
    case 'critical':
      return {kind: 'critical-disk', free: space.free}
    default:
      throw new Error('Unknown disk space level.')
  }
}

/**
 * Worst first, and only the worst shows: offline stops every Provider, a
 * sign-in waits on the user, a critical disk blocks large writes, a restart
 * passes by itself, and a low disk only warns.
 */
export function bandOf(
  online: boolean,
  statuses: ProviderStatus[],
  disk: DiskState
): Band | null {
  if (!online) return {kind: 'offline'}

  const diskWarning = diskBand(disk)

  return (
    providerBand(statuses, 'signed-out') ??
    (diskWarning?.kind === 'critical-disk' ? diskWarning : null) ??
    providerBand(statuses, 'restarting') ??
    diskWarning
  )
}

interface Words {
  headline: string
  detail: string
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
    case 'low-disk':
      return {
        headline: `Your disk is almost full (${formatSize(band.free)} left).`,
        detail: '',
        warns: true,
      }
    case 'critical-disk':
      return {
        headline: `Your disk is almost out of space (${formatSize(band.free)} left).`,
        detail:
          'Replies keep running, but anything that needs more room on it is refused until you free up space.',
        warns: true,
      }
    default:
      throw new Error('Unknown band.')
  }
}
