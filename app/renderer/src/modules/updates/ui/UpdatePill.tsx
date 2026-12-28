import {releasePageOf} from '@uz/contract/updates'

import {useUpdate} from '../use-updates'
import {ExternalLink} from './ExternalLink'
import {UpdateButton} from './UpdateButton'

export function UpdatePill() {
  const {state} = useUpdate()

  // The band above the canvas says what failed.
  if (state.status === 'none' || state.status === 'failed') return null

  return (
    <section
      aria-label="Update"
      className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border bg-background px-3 py-2 text-xs"
    >
      {state.status === 'available' && (
        <p role="status" className="w-full font-medium">
          Update available
        </p>
      )}
      <UpdateButton size="xs" />
      {state.status === 'available' && (
        <ExternalLink href={releasePageOf(state.version)}>
          What’s new
        </ExternalLink>
      )}
    </section>
  )
}
