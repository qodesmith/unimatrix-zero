import type {ProviderId} from '@uz/contract/providers'

import {PROVIDER_NAMES} from '@uz/contract/providers'

function runningLine(count: number, stopping: string) {
  return count === 1
    ? `1 Reply is running. ${stopping} stops it.`
    : `${count} Replies are running. ${stopping} stops them.`
}

export function signOutDescription(provider: ProviderId) {
  return `Ends your sign-in. ${PROVIDER_NAMES[provider]} stays set up; sign in again to pick up where you left off.`
}

export function removeDescription(provider: ProviderId) {
  const name = PROVIDER_NAMES[provider]

  return `Removes ${name} from this app. Your Trees stay. You can download ${name} again later.`
}

/** Signing out asks first only while Replies run. */
export function signOutWords(provider: ProviderId, count: number) {
  return {
    title: `Sign out of ${PROVIDER_NAMES[provider]}?`,
    running: runningLine(count, 'Signing out'),
  }
}

/** `count` is null until main has counted the running Replies. */
export function removeWords(provider: ProviderId, count: number | null) {
  const name = PROVIDER_NAMES[provider]

  return {
    title: `Remove ${name}?`,
    running:
      count === null || count === 0
        ? null
        : runningLine(count, `Removing ${name}`),
    description: removeDescription(provider),
    confirm: `Remove ${name}`,
  }
}
