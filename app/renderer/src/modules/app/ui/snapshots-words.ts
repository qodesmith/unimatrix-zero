import type {AppEvent} from '@uz/contract/events'

import {notEnoughSpaceFor} from '@uz/contract/sizes'

export function howToFix({
  noSpace,
}: Extract<AppEvent, {type: 'SNAPSHOTS_DOWNLOAD_FAILED'}>) {
  if (!noSpace) return 'Check your internet connection, then try again.'

  return `${notEnoughSpaceFor('Downloading file history', noSpace.bytes, noSpace.free)}. Free up space, then try again.`
}
