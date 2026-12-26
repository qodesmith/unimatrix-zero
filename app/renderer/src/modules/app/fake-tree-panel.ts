import type {Answers} from '#modules/test-main/main'
import type {CommandOutcome} from '@uz/contract/commands'
import type {Tree} from '@uz/contract/trees'

import {sameGrant} from '@uz/contract/permissions'

type ChangeTree = (
  treeId: string,
  edit: (tree: Tree) => Tree
) => CommandOutcome<'tree.open'>

export function fakeTreePanel(changeTree: ChangeTree): Answers {
  return {
    'tree.set-tools': ({treeId, changes}) =>
      changeTree(treeId, tree => ({
        ...tree,
        tools: {...tree.tools, ...changes},
      })),
    'tree.set-setup-command': ({treeId, command}) =>
      changeTree(treeId, tree => ({
        ...tree,
        setupCommand: command.trim() || null,
      })),
    'tree.set-permission-mode': ({treeId, mode}) =>
      changeTree(treeId, tree => ({...tree, permissionMode: mode})),
    'tree.revoke-grant': ({treeId, grant: revoked}) =>
      changeTree(treeId, tree => ({
        ...tree,
        grants: tree.grants.filter(grant => !sameGrant(grant, revoked)),
      })),
  }
}
