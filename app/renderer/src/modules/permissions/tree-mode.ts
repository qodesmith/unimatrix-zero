import type {PermissionMode} from '@uz/contract/permissions'

import {useCommand} from '#modules/bridge/main'
import {useSettings} from '#modules/settings/main'

import {MODES, MODE_NAMES} from './modes'

/** 'global' while the Tree has no mode of its own. */
export type TreeModeChoice = PermissionMode | 'global'

/** The label's menu and the Tree panel offer the same choices. */
export function useTreeMode(treeId: string, ownMode: PermissionMode | null) {
  const {permissionMode: globalMode} = useSettings()
  const command = useCommand()

  const choices: {
    value: TreeModeChoice
    label: string
    description?: string
  }[] = [
    ...MODES,
    {
      value: 'global',
      label: `Use the global mode (${MODE_NAMES[globalMode]})`,
    },
  ]

  function choose(choice: TreeModeChoice) {
    void command.run({
      type: 'tree.set-permission-mode',
      treeId,
      mode: choice === 'global' ? null : choice,
    })
  }

  const choice: TreeModeChoice = ownMode ?? 'global'

  return {
    effective: ownMode ?? globalMode,
    choice,
    choices,
    choose,
    error: command.error,
  }
}
