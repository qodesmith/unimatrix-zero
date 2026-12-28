import type {ReportFor} from '#modules/reports/main'
import type {DiskState} from './disk-store'
import type {Crash} from '@uz/contract/diagnostics'
import type {
  ProgramTrouble,
  ProviderId,
  ProviderStatus,
} from '@uz/contract/providers'
import type {Update, UpdateFailure} from '@uz/contract/updates'

import {updateFailedWords} from '#modules/updates/main'
import {PROVIDER_NAMES} from '@uz/contract/providers'
import {formatSize} from '@uz/contract/sizes'

export type Band =
  | ({kind: 'crash'} & Crash)
  | {kind: 'update-failed'; failure: UpdateFailure}
  | {kind: 'offline'}
  | {kind: 'signed-out'; provider: ProviderId}
  | {kind: 'wont-start'; provider: ProviderId}
  | {kind: 'host-failed'; provider: ProviderId}
  | {kind: 'downloading'; provider: ProviderId; percent: number}
  | {kind: 'download-failed'; provider: ProviderId}
  | {kind: 'still-wont-start'; provider: ProviderId}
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

function expiredBand(statuses: ProviderStatus[]): Band | null {
  const hit = statuses.find(
    status => status.status === 'signed-out' && status.signedOutBy === 'expiry'
  )

  return hit ? {kind: 'signed-out', provider: hit.provider} : null
}

function percentOf(
  progress: Extract<ProgramTrouble, {state: 'downloading'}>['progress']
) {
  if (!progress || progress.totalBytes === 0) return 0

  return Math.min(
    100,
    Math.floor((progress.receivedBytes / progress.totalBytes) * 100)
  )
}

function troubleBand(provider: ProviderId, trouble: ProgramTrouble): Band {
  switch (trouble.state) {
    case 'wont-start':
      return {kind: 'wont-start', provider}
    case 'downloading':
      return {
        kind: 'downloading',
        provider,
        percent: percentOf(trouble.progress),
      }
    case 'download-failed':
      return {kind: 'download-failed', provider}
    case 'still-wont-start':
      return {kind: 'still-wont-start', provider}
    default:
      throw new Error('Unknown program trouble.')
  }
}

function programBand(statuses: ProviderStatus[]): Band | null {
  const troubled = statuses.find(status => status.program !== null)

  if (troubled?.program) return troubleBand(troubled.provider, troubled.program)

  const failed = statuses.find(status => status.status === 'failed')

  return failed ? {kind: 'host-failed', provider: failed.provider} : null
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

function updateBand(update: Update): Band | null {
  return update.status === 'failed'
    ? {kind: 'update-failed', failure: update.failure}
    : null
}

export function bandOf(
  online: boolean,
  statuses: ProviderStatus[],
  disk: DiskState,
  crash: Crash | null,
  update: Update
): Band | null {
  if (crash) {
    // Try again alone can't say why the fix didn't download.
    return crash.fixedIn !== null && update.status === 'failed'
      ? {kind: 'update-failed', failure: update.failure}
      : {kind: 'crash', ...crash}
  }

  if (!online) return {kind: 'offline'}

  const diskWarning = diskBand(disk)

  return (
    expiredBand(statuses) ??
    programBand(statuses) ??
    (diskWarning?.kind === 'critical-disk' ? diskWarning : null) ??
    providerBand(statuses, 'restarting') ??
    updateBand(update) ??
    diskWarning
  )
}

function aboutCrash({process, reported, fixedIn}: Crash) {
  const report: ReportFor = {kind: 'crash', process}

  if (fixedIn !== null) {
    return {
      detail: `Your Trees are safe. This is fixed in version ${fixedIn}.`,
      report: null,
    }
  }

  return reported === null
    ? {detail: 'Your Trees are safe.', report}
    : {
        detail: `Your Trees are safe. You’ve reported this before (#${reported}).`,
        report: null,
      }
}

interface Words {
  headline: string
  detail: string
  warns: boolean
  downloadAgain: ProviderId | null
  report: ReportFor | null
}

export function wordsOf(band: Band): Words {
  switch (band.kind) {
    case 'crash':
      return {
        headline:
          band.process === 'renderer'
            ? 'The window stopped unexpectedly and was reloaded.'
            : 'Unimatrix Zero quit unexpectedly last time.',
        warns: true,
        downloadAgain: null,
        ...aboutCrash(band),
      }
    case 'update-failed':
      return {
        ...updateFailedWords(band.failure),
        warns: true,
        downloadAgain: null,
        report: null,
      }
    case 'offline':
      return {
        headline: 'You’re offline.',
        detail:
          'Sending waits for the connection. Browsing, search, Exports and Archives still work.',
        warns: false,
        downloadAgain: null,
        report: null,
      }
    case 'signed-out':
      return {
        headline: `${PROVIDER_NAMES[band.provider]} needs you to sign in again.`,
        detail: 'Sign-ins expire every few weeks. Nothing is lost.',
        warns: true,
        downloadAgain: null,
        report: null,
      }
    case 'wont-start':
      return {
        headline: `${PROVIDER_NAMES[band.provider]} couldn’t start.`,
        detail: 'Its files are missing or damaged. Your Trees are safe.',
        warns: true,
        downloadAgain: band.provider,
        report: null,
      }
    case 'host-failed':
      return {
        headline: `${PROVIDER_NAMES[band.provider]} stopped unexpectedly and couldn’t start again.`,
        detail: 'A fresh download usually fixes this. Your Trees are safe.',
        warns: true,
        downloadAgain: band.provider,
        report: null,
      }
    case 'downloading':
      return {
        headline: `Downloading ${PROVIDER_NAMES[band.provider]}… ${band.percent}%`,
        detail: 'Sending waits until it’s ready.',
        warns: false,
        downloadAgain: null,
        report: null,
      }
    case 'download-failed':
      return {
        headline: `${PROVIDER_NAMES[band.provider]} didn’t finish downloading.`,
        detail: 'Check your connection and try again. Your Trees are safe.',
        warns: true,
        downloadAgain: band.provider,
        report: null,
      }
    case 'still-wont-start':
      return {
        headline: `${PROVIDER_NAMES[band.provider]} still couldn’t start after a fresh download.`,
        detail:
          'Please report this problem so it can be fixed. Your Trees are safe.',
        warns: true,
        downloadAgain: null,
        report: {kind: 'still-wont-start', provider: band.provider},
      }
    case 'restarting':
      return {
        headline: `${PROVIDER_NAMES[band.provider]} stopped unexpectedly and is starting again.`,
        detail: 'Sending waits until it’s ready.',
        warns: false,
        downloadAgain: null,
        report: null,
      }
    case 'low-disk':
      return {
        headline: `Your disk is almost full (${formatSize(band.free)} left).`,
        detail: '',
        warns: true,
        downloadAgain: null,
        report: null,
      }
    case 'critical-disk':
      return {
        headline: `Your disk is almost full (${formatSize(band.free)} left).`,
        detail:
          'Replies keep running, but anything that needs more room on it is refused until you free up space.',
        warns: true,
        downloadAgain: null,
        report: null,
      }
    default:
      throw new Error('Unknown band.')
  }
}
