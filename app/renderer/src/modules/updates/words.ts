import type {UpdateFailure} from '@uz/contract/updates'

import {notEnoughSpaceFor} from '@uz/contract/sizes'

const STILL_WORKS = 'The version you have still works.'

export function releasePageOf(version: string) {
  return `https://github.com/qodesmith/unimatrix-zero/releases/tag/v${version}`
}

export function updateFailedWords(failure: UpdateFailure) {
  if (failure.reason === 'unverified') {
    return {
      headline: 'The update didn’t pass its safety check.',
      detail: STILL_WORKS,
    }
  }

  const {noSpace} = failure

  return {
    headline: 'The update didn’t finish downloading.',
    detail: noSpace
      ? `${STILL_WORKS} ${notEnoughSpaceFor('The update', noSpace.bytes, noSpace.free)}. Free up some space and try again.`
      : `${STILL_WORKS} Check your connection and try again.`,
  }
}
