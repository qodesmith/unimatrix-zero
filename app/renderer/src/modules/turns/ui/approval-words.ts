import type {ApprovalAction} from '@uz/contract/permissions'

import {fileName} from '../file-name'

export function landsOutsideTree(action: ApprovalAction) {
  return !(action.kind === 'edit' && action.inTreeFiles)
}

function listed(names: string[]) {
  if (names.length < 3) return names.join(' and ')

  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}

export function whatItDoes(
  action: ApprovalAction,
  serverName: (id: string) => string
) {
  switch (action.kind) {
    case 'edit':
      return `edit ${listed(action.inTreeFiles ? action.paths.map(fileName) : action.paths)}`
    case 'command':
      if (!action.outsideSandbox) return 'run this command'

      return action.credentialsDenied
        ? 'run this command outside the Sandbox'
        : 'run this command on your whole computer'
    case 'host':
      return `connect to ${action.host}`
    case 'mcp-tool':
      return `use ${action.tool} from ${serverName(action.server)}`
    case 'tool':
      return `use ${action.name}`
    default:
      throw new Error('Unknown action.')
  }
}

export function whatItCouldReach(action: ApprovalAction) {
  if (action.kind === 'host' && action.fromCommand) {
    return `A command wants this connection. With it, the command could send your files to ${action.host} and download from there.`
  }

  if (action.kind !== 'command' || !action.outsideSandbox) return null

  return action.credentialsDenied
    ? 'Outside the Sandbox, it could read and change your files and reach the internet.'
    : 'Outside the Sandbox, it could read and change any of your files, use your saved logins and reach the internet.'
}
