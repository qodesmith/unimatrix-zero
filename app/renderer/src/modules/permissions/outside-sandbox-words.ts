import type {EmptyDrives, ProviderId} from '@uz/contract/providers'

import {PROVIDER_NAMES, emptyDrivesSentence} from '@uz/contract/providers'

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
