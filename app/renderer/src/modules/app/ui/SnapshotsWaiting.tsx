import type {AppEvent} from '@uz/contract/events'

import {bridge} from '#modules/bridge/main'
import {notEnoughSpaceFor} from '@uz/contract/sizes'
import {useEffect} from 'react'
import {toast} from 'sonner'

const DOWNLOAD_TOAST = 'snapshots-download'

function howToFix({
  noSpace,
}: Extract<AppEvent, {type: 'SNAPSHOTS_DOWNLOAD_FAILED'}>) {
  if (!noSpace) return 'Check your internet connection, then try again.'

  return `${notEnoughSpaceFor('Downloading file history', noSpace.bytes, noSpace.free)}. Free up space, then try again.`
}

export function SnapshotsWaiting() {
  useEffect(
    () =>
      bridge().subscribe(event => {
        if (event.type === 'SNAPSHOTS_WAITING') {
          toast('File history starts once a download finishes', {
            id: DOWNLOAD_TOAST,
            description:
              'Unimatrix Zero is still getting what it needs to keep your files as they stood at each Reply.',
          })
        }

        if (event.type === 'SNAPSHOTS_DOWNLOAD_FAILED') {
          toast('File history couldn’t download', {
            id: DOWNLOAD_TOAST,
            description: `Unimatrix Zero can’t keep your files as they stood at each Reply until it does. ${howToFix(event)}`,
            duration: Infinity,
            action: {
              label: 'Try again',
              onClick: () => {
                void bridge().send({type: 'snapshots.download-again'})
              },
            },
          })
        }

        if (event.type === 'SNAPSHOTS_DOWNLOADED') toast.dismiss(DOWNLOAD_TOAST)

        if (event.type === 'SNAPSHOTS_NEED_NEWER_LINUX') {
          toast('File history can’t work on this computer', {
            description:
              'It needs a newer version of Linux, such as Ubuntu 22.04 or later.',
          })
        }
      }),
    []
  )

  return null
}
