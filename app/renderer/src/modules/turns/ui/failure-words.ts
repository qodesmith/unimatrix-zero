import type {
  ModelChoice,
  ProviderId,
  ProviderStatus,
} from '@uz/contract/providers'
import type {RunFailure} from '@uz/contract/turns'

import {atTime} from '#modules/usage/main'
import {PROVIDER_NAMES} from '@uz/contract/providers'

const NOT_READY: Record<
  Exclude<ProviderStatus['status'], 'ready'>,
  (name: string) => string
> = {
  'signed-out': name => `Sign in to ${name} again to retry`,
  'not-connected': name => `Connect ${name} to retry`,
  starting: name => `${name} is starting…`,
  restarting: name => `${name} is starting…`,
  failed: name => `${name} isn’t running`,
}

export function retryHeldBecause(
  online: boolean,
  status: ProviderStatus['status'] | null,
  provider: ProviderId
) {
  if (!online) return 'Offline · Retry waits for the connection'

  if (status === null) return ''

  if (status === 'ready') return null

  return NOT_READY[status](PROVIDER_NAMES[provider])
}

export function retryHeldForSignIn(
  online: boolean,
  status: ProviderStatus['status'] | null
) {
  return online && status === 'signed-out'
}

export interface RetryOption {
  label: string
  provider: ProviderId
  status: ProviderStatus['status'] | null
  held: string | null
  model?: ModelChoice
}

export function retryOption(
  online: boolean,
  option: Omit<RetryOption, 'held'>
): RetryOption {
  return {
    ...option,
    held: retryHeldBecause(online, option.status, option.provider),
  }
}

/** Offline holds both the same way, so it is said once. */
export function heldOnce(options: RetryOption[]) {
  return options.flatMap((option, at) => {
    const {held} = option

    return held && options.findIndex(one => one.held === held) === at
      ? [{...option, held}]
      : []
  })
}

const wholeNumber = new Intl.NumberFormat()

function upcoming({resetsAt}: RunFailure, now: number) {
  return resetsAt !== undefined && Date.parse(resetsAt) > now ? resetsAt : null
}

const FAILURE_LINES: Record<
  RunFailure['code'],
  (failure: RunFailure, name: string, now: number) => string
> = {
  'connection-lost': () => 'Connection lost',
  'limit-reached': (failure, _, now) => {
    const resetsAt = upcoming(failure, now)

    return resetsAt === null
      ? 'Limit reached'
      : `Limit reached · back ${atTime(resetsAt, now)}`
  },
  'program-crashed': (_, name) => `${name} stopped unexpectedly`,
  'host-crashed': (_, name) => `${name} stopped unexpectedly`,
  'disk-full': () => 'Disk full',
  'host-unreachable': (_, name) => `${name} could not be reached`,
  'driver-error': ({message}) => message,
  'working-copy-failed': ({message}) => message,
  'provider-error': ({message}) => message,
  'too-long': ({promptChars, maxPromptChars}) =>
    promptChars === undefined || maxPromptChars === undefined
      ? 'Too long for the Context window'
      : `Prompt too long · ${wholeNumber.format(promptChars)} characters, limit ${wholeNumber.format(maxPromptChars)}`,
  'needs-app-update': () => 'Needs an app update',
  'fake-failure': ({message}) => message,
  'signed-out': (_, name) => `Signed out of ${name}`,
  'org-not-allowed': (_, name) =>
    `Your organization doesn’t allow this account to use ${name} here · ask its admin`,
  'account-on-hold': (_, name) =>
    `Your ${name} account is on hold · check it on ${name}’s website`,
  'needs-verification': (_, name) =>
    `${name} needs you to verify your account · do that on ${name}’s website, then Retry`,
  'program-wont-start': (_, name) =>
    `${name} couldn’t start · Download ${name} again, then Retry`,
  'provider-removed': (_, name) => `Stopped: you removed ${name}`,
  'provider-signed-out': (_, name) => `Stopped: you signed out of ${name}`,
}

export function describeFailure(
  failure: RunFailure,
  provider: ProviderId,
  now: number
) {
  return FAILURE_LINES[failure.code](failure, PROVIDER_NAMES[provider], now)
}

/**
 * Until a limit resets, Retry would only be refused again, so the chip offers
 * a Model on the other Provider instead.
 */
export function retriesOffered(failure: RunFailure | null, now: number) {
  if (failure?.code === 'too-long') return {retryWith: false, retry: false}

  if (failure?.code !== 'limit-reached') return {retryWith: false, retry: true}

  if (failure.resetsAt === undefined) return {retryWith: true, retry: true}

  const holds = upcoming(failure, now) !== null

  return {retryWith: holds, retry: !holds}
}

const APP_STOPS: readonly RunFailure['code'][] = [
  'provider-removed',
  'provider-signed-out',
]

/** Main puts its own reason on a Reply it stopped. */
export function stoppedLine(failure: RunFailure | null, provider: ProviderId) {
  return failure && APP_STOPS.includes(failure.code)
    ? describeFailure(failure, provider, Date.now())
    : 'Stopped'
}
