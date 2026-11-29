import type {PermissionMode} from '@uz/contract/permissions'

import {PermissionModeSchema} from '@uz/contract/permissions'

export const MODE_NAMES: Record<PermissionMode, string> = {
  'full-access': 'Full access',
  auto: 'Auto',
  'auto-accept-edits': 'Auto-accept edits',
  supervised: 'Supervised',
}

const WITHOUT_ASKING: Record<PermissionMode, string> = {
  'full-access':
    'Everything: it edits any file and runs any command, with no Sandbox.',
  auto: 'Whatever the Reviewer, another AI, approves in your place. Commands run inside the Sandbox.',
  'auto-accept-edits':
    'Edits to the Tree’s files, and commands that stay inside the Sandbox.',
  supervised:
    'Reading files, and commands that only read, such as listing a folder.',
}

export const MODES = PermissionModeSchema.options.map(mode => ({
  value: mode,
  label: MODE_NAMES[mode],
  description: WITHOUT_ASKING[mode],
}))
