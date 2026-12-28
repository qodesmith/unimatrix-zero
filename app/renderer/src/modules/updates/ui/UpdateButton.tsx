import type {ComponentProps} from 'react'

import {Button} from '#shadcn/ui/button'

import {useUpdate} from '../use-updates'
import {RestartButton} from './RestartButton'

export function UpdateButton({
  size,
}: Pick<ComponentProps<typeof Button>, 'size'>) {
  const {state, download} = useUpdate()

  switch (state.status) {
    case 'none':
      return null
    case 'available':
      return (
        <Button size={size} onClick={download}>
          Download
        </Button>
      )
    case 'downloading':
      return (
        <span className="text-xs text-muted-foreground tabular-nums">
          Downloading… {state.percent}%
        </span>
      )
    case 'ready':
      return <RestartButton size={size} />
    case 'failed':
      return (
        <Button size={size} onClick={download}>
          Try again
        </Button>
      )
    default:
      throw new Error('Unknown update state.')
  }
}
