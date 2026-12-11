import type {EmptyDrives, ProviderId} from '@uz/contract/providers'

import {PROVIDER_NAMES, drivesListed} from '@uz/contract/providers'

function emptyDrivesSentence(emptyDrives: EmptyDrives) {
  const drives = drivesListed(emptyDrives)

  return emptyDrives.length === 1
    ? `Drive ${drives} has nothing in it`
    : `Drives ${drives} have nothing in them`
}

export function outsideSandboxNoticeFor(
  provider: ProviderId,
  emptyDrives: EmptyDrives,
  toldFor: readonly ProviderId[]
) {
  if (toldFor.includes(provider)) return null

  return {
    body: `${emptyDrivesSentence(emptyDrives)}, so ${PROVIDER_NAMES[provider]} can’t run a command outside the Sandbox on this computer. Commands inside the Sandbox still work.`,
    toldFor: [...toldFor, provider],
  }
}
