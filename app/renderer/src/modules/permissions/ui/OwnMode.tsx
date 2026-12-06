import type {PermissionMode} from '@uz/contract/permissions'

import {MODE_NAMES} from '../modes'

export function OwnMode({mode}: {mode: PermissionMode | null}) {
  if (mode === null) return null

  return (
    <span className="text-muted-foreground">{` · ${MODE_NAMES[mode]}`}</span>
  )
}
