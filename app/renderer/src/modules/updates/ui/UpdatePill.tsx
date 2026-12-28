import type {ReactNode} from 'react'

import {useUpdate} from '../use-updates'
import {releasePageOf} from '../words'
import {ExternalLink} from './ExternalLink'
import {UpdateButton} from './UpdateButton'

export function UpdatePill() {
  const {state} = useUpdate()

  switch (state.status) {
    case 'none':
    case 'failed':
      return null
    case 'available':
      return (
        <Pill>
          <p role="status" className="w-full font-medium">
            Update available
          </p>
          <UpdateButton size="xs" />
          <ExternalLink href={releasePageOf(state.version)}>
            What’s new
          </ExternalLink>
        </Pill>
      )
    case 'downloading':
    case 'ready':
      return (
        <Pill>
          <UpdateButton size="xs" />
        </Pill>
      )
    default:
      throw new Error('Unknown update state.')
  }
}

function Pill({children}: {children: ReactNode}) {
  return (
    <section
      aria-label="Update"
      className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border bg-background px-3 py-2 text-xs"
    >
      {children}
    </section>
  )
}
