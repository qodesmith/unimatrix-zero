import type {SandboxFolders} from './permissions'
import type {SandboxSettings} from '@anthropic-ai/claude-agent-sdk'
import type {ReplyRequest} from '@uz/contract/host'

import {
  credentialFolders,
  hasSandbox,
  packageCaches,
} from '#modules/sandbox/main'
import {isAtOrUnder} from '#modules/tree-folder/main'
import os from 'node:os'

/**
 * Even a Bash allow rule then brings the retry outside the Sandbox to
 * `canUseTool`, where no grant for the command covers it (ADR 0018).
 */
const LEAVING_THE_SANDBOX = 'Bash(dangerouslyDisableSandbox:true)'

/** `//` names an absolute path; with one `/` the rule matches nothing. */
function readDenied(folder: string) {
  return `Read(/${folder}/**)`
}

function sandboxOf(
  {treeFolder, treesFolder, hiddenFolders, attachmentFolders}: SandboxFolders,
  home: string,
  autoAllowBashIfSandboxed: boolean
): SandboxSettings {
  return {
    enabled: true,
    failIfUnavailable: false,
    allowUnsandboxedCommands: true,
    autoAllowBashIfSandboxed,
    network: {allowedDomains: []},
    filesystem: {
      allowWrite: [treeFolder, os.tmpdir(), ...packageCaches(home)],
      denyRead: [
        treesFolder,
        attachmentFolders.all,
        ...credentialFolders(home),
        ...hiddenFolders,
      ],
      allowRead: [treeFolder, attachmentFolders.own],
    },
  }
}

/**
 * Deny rules beat the read hook, except for the hidden folder holding
 * `claude`'s config folder, which only the hook guards. Under Auto the ask
 * rule is left out, since it would take the choice to leave the Sandbox from
 * the classifier (`claude-auto-review`); Auto-accept edits runs a command
 * inside the Sandbox unasked.
 */
export function sandboxSettings(
  request: Pick<ReplyRequest, 'permissionMode' | 'vendorProgram'> &
    SandboxFolders,
  platform: NodeJS.Platform
) {
  if (request.permissionMode === 'full-access') return {}

  const home = os.homedir()
  const {hiddenFolders, vendorProgram, permissionMode} = request

  const denied = hiddenFolders.filter(
    folder => !isAtOrUnder(folder, vendorProgram.configDir)
  )

  return {
    sandbox: hasSandbox(platform)
      ? sandboxOf(request, home, permissionMode === 'auto-accept-edits')
      : {enabled: false},
    permissions: {
      deny: [...credentialFolders(home), ...denied].map(readDenied),
      ask: permissionMode === 'auto' ? [] : [LEAVING_THE_SANDBOX],
    },
  }
}
