import type {PermissionMode} from '@uz/contract/permissions'

import {useCommand} from '#modules/bridge/main'
import {useSettings} from '#modules/settings/main'

import {MODES, MODE_NAMES} from './modes'

export type TreeModeChoice = PermissionMode | 'global'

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

  /** Returns the mode the Tree then runs under. */
  function choose(choice: TreeModeChoice) {
    void command.run({
      type: 'tree.set-permission-mode',
      treeId,
      mode: choice === 'global' ? null : choice,
    })

    return choice === 'global' ? globalMode : choice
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
