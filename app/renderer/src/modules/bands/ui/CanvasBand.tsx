import type {Band} from '../bands'

import {useConnections} from '#modules/connections/main'
import {useOnline} from '#modules/online/main'
import {Button} from '#shadcn/ui/button'
import {PROVIDER_NAMES} from '@uz/contract/providers'
import {cn} from 'cn'

import {bandOf} from '../bands'

interface Words {
  headline: string
  detail: string
  warns: boolean
}

function wordsOf(band: Band): Words {
  switch (band.kind) {
    case 'offline':
      return {
        headline: 'You’re offline.',
        detail:
          'Sending waits for the connection. Browsing, search, Exports and Archives still work.',
        warns: false,
      }
    case 'signed-out':
      return {
        headline: `${PROVIDER_NAMES[band.provider]} needs you to sign in again.`,
        detail: 'Sign-ins expire every few weeks. Nothing is lost.',
        warns: true,
      }
    case 'restarting':
      return {
        headline: `${PROVIDER_NAMES[band.provider]} stopped unexpectedly and is starting again.`,
        detail: 'Sending waits until it’s ready.',
        warns: false,
      }
    default:
      throw new Error('Unknown band.')
  }
}

/** Overlays the top of the canvas, so nothing under it moves. */
export function CanvasBand() {
  const connections = useConnections()
  const band = bandOf(useOnline(), connections.state.statuses)

  if (!band) return null

  const {headline, detail, warns} = wordsOf(band)

  return (
    <div
      className={cn(
        'absolute inset-x-0 top-0 z-40 flex items-center gap-3 border-b bg-background px-4 py-1.5 text-xs shadow-sm',
        warns && 'border-warning/50'
      )}
    >
      <p role="status" className="min-w-0 flex-1">
        <span className="font-medium">{headline}</span>{' '}
        <span className="text-muted-foreground">{detail}</span>
      </p>
      {band.kind === 'signed-out' && (
        <Button
          size="sm"
          className="h-6 px-2 text-xs"
          onClick={() => void connections.signInAgain(band.provider)}
        >
          Sign in again
        </Button>
      )}
    </div>
  )
}
