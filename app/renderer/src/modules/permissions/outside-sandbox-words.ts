import type {ProviderId} from '@uz/contract/providers'

import {PROVIDER_NAMES} from '@uz/contract/providers'

function listed(emptyDrives: readonly string[]) {
  const last = emptyDrives.slice(-1).join('')
  const before = emptyDrives.slice(0, -1).join(', ')

  return before === '' ? last : `${before} and ${last}`
}

function emptyNow(emptyDrives: readonly string[]) {
  const drives = listed(emptyDrives)

  return emptyDrives.length === 1
    ? `Drive ${drives} has nothing in it, like a disc drive with no disc or a card reader with no card. While it’s empty`
    : `Drives ${drives} have nothing in them, like a disc drive with no disc or a card reader with no card. While they’re empty`
}

export function outsideSandboxNoticeFor(
  provider: ProviderId,
  emptyDrives: readonly string[],
  toldFor: readonly ProviderId[]
) {
  if (toldFor.includes(provider)) return null

  return {
    body: `${emptyNow(emptyDrives)}, ${PROVIDER_NAMES[provider]} can’t run a command outside the Sandbox on this computer. Commands inside the Sandbox still work.`,
    toldFor: [...toldFor, provider],
  }
}
