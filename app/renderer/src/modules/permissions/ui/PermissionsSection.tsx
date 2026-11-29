import {Choice, useSettings, useUpdateSettings} from '#modules/settings/main'

import {MODES} from '../modes'

export function PermissionsSection() {
  const {permissionMode} = useSettings()
  const update = useUpdateSettings()

  return (
    <Choice
      legend="Permission mode"
      reachNote="Every Tree that doesn't use its own mode, from the next Reply."
      value={permissionMode}
      options={MODES}
      onChange={mode => void update({permissionMode: mode})}
    />
  )
}
