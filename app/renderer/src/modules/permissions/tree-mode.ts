import type {PermissionMode} from '@uz/contract/permissions'
import type {ProviderId} from '@uz/contract/providers'

import {useCommand} from '#modules/bridge/main'
import {useSettings} from '#modules/settings/main'

import {MODE_NAMES, MODES} from './modes'
import {useSandboxNotice} from './use-sandbox-notice'

export type TreeModeChoice = PermissionMode | 'global'

export function useTreeMode(treeId: string, ownMode: PermissionMode | null) {
  const globalMode = useSettings(settings => settings.permissionMode)
  const command = useCommand()
  const sandbox = useSandboxNotice()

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

  async function choose(choice: TreeModeChoice) {
    const done = await command.run({
      type: 'tree.set-permission-mode',
      treeId,
      mode: choice === 'global' ? null : choice,
    })

    if (done) sandbox.chosen(choice === 'global' ? globalMode : choice)
  }

  const choice: TreeModeChoice = ownMode ?? 'global'
  const effective = ownMode ?? globalMode

  return {
    effective,
    choice,
    choices,
    choose,
    sent: (provider: ProviderId) => sandbox.sent(effective, provider),
    error: command.error,
  }
}
