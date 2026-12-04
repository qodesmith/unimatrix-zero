import type {Command, CommandOutcome, CommandType} from '@uz/contract/commands'
import type {Tree} from '@uz/contract/trees'

import {sameGrant} from '@uz/contract/permissions'

const TREE_SETTINGS = [
  'tree.set-tools',
  'tree.set-setup-command',
  'tree.set-permission-mode',
  'tree.revoke-grant',
  'trees.use-global-permission-mode',
] as const

export type TreeSettingCommand = Extract<
  Command,
  {type: (typeof TREE_SETTINGS)[number]}
>

export function isTreeSettingCommand(
  command: Command
): command is TreeSettingCommand {
  return TREE_SETTINGS.some(type => type === command.type)
}

type ChangeTree = (
  treeId: string,
  edit: (tree: Tree) => Tree
) => CommandOutcome<CommandType>

/**
 * Answers the commands that change a Tree's own settings, each publishing the
 * changed Tree.
 */
export function fakeTreeSettings(changeTree: ChangeTree) {
  return (command: TreeSettingCommand): CommandOutcome<CommandType> => {
    switch (command.type) {
      case 'tree.set-tools': {
        const {changes} = command

        return changeTree(command.treeId, tree => ({
          ...tree,
          tools: {...tree.tools, ...changes},
        }))
      }

      case 'tree.set-setup-command': {
        const setupCommand = command.command.trim() || null

        return changeTree(command.treeId, tree => ({...tree, setupCommand}))
      }

      case 'tree.set-permission-mode': {
        const permissionMode = command.mode

        return changeTree(command.treeId, tree => ({...tree, permissionMode}))
      }

      case 'tree.revoke-grant': {
        const revoked = command.grant

        return changeTree(command.treeId, tree => ({
          ...tree,
          grants: tree.grants.filter(grant => !sameGrant(grant, revoked)),
        }))
      }

      case 'trees.use-global-permission-mode':
        for (const treeId of command.treeIds) {
          changeTree(treeId, tree => ({...tree, permissionMode: null}))
        }

        return {ok: true, value: {}}

      default:
        throw new Error('Unknown Tree setting.')
    }
  }
}
