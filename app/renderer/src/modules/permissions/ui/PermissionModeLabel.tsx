import {useSettings, useSettingsSheet} from '#modules/settings/main'
import {InputGroupButton} from '#shadcn/ui/input-group'
import {ShieldIcon} from 'lucide-react'

import {MODE_NAMES} from '../modes'

/** Sits beside the Input, as the Model picker does, and opens Settings. */
export function PermissionModeLabel() {
  const {permissionMode} = useSettings()
  const sheet = useSettingsSheet()
  const name = MODE_NAMES[permissionMode]

  return (
    <InputGroupButton
      aria-label={`Permission mode: ${name}`}
      className="h-6 gap-1 px-1.5 font-normal text-muted-foreground"
      onClick={() => sheet.show('Permissions')}
    >
      <ShieldIcon />
      <span className="truncate">{name}</span>
    </InputGroupButton>
  )
}
