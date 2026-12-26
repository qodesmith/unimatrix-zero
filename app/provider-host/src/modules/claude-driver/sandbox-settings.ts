import type {UserHome} from '#modules/sandbox/main'
import type {SandboxFolders} from './permissions'
import type {SandboxSettings} from '@anthropic-ai/claude-agent-sdk'
import type {ReplyRequest} from '@uz/contract/host'
import type {SandboxAvailability} from '@uz/contract/providers'

import {credentialFolders, packageCaches, userHome} from '#modules/sandbox/main'
import {isAtOrUnder, workingCopySplits} from '#modules/tree-folder/main'
import os from 'node:os'

import {SANDBOXED_MODES} from './modes'

const LEAVING_THE_SANDBOX = 'Bash(dangerouslyDisableSandbox:true)'

/** `//` means an absolute path; with one `/` the rule matches nothing. */
function readDenied(folder: string, platform: NodeJS.Platform) {
  const posix =
    platform === 'win32'
      ? folder
          .replace(
            /^([A-Za-z]):/,
            (_, drive: string) => `/${drive.toLowerCase()}`
          )
          .replaceAll('\\', '/')
      : folder

  return `Read(/${posix}/**)`
}

function sandboxOf(
  folders: SandboxFolders,
  user: UserHome,
  autoAllowBashIfSandboxed: boolean
): SandboxSettings {
  const {
    workingCopy,
    treesFolder,
    workingCopiesFolder,
    hiddenFolders,
    attachmentFolders,
  } = folders

  return {
    enabled: true,
    failIfUnavailable: false,
    allowUnsandboxedCommands: true,
    autoAllowBashIfSandboxed,
    network: {allowedDomains: []},
    filesystem: {
      allowWrite: [workingCopy, os.tmpdir(), ...packageCaches(user)],
      denyRead: [
        treesFolder,
        workingCopiesFolder,
        attachmentFolders.all,
        ...credentialFolders(user),
        ...hiddenFolders,
      ],
      allowRead: [
        ...workingCopySplits(folders).map(split => split.own),
        attachmentFolders.own,
      ],
    },
  }
}

/** Only the read hook guards the hidden folder that holds `configDir`. */
export function sandboxSettings(
  request: Pick<ReplyRequest, 'permissionMode' | 'vendorProgram'> &
    SandboxFolders,
  probed: SandboxAvailability,
  platform: NodeJS.Platform
) {
  if (request.permissionMode === 'full-access') return {}

  const user = userHome(platform)
  const {hiddenFolders, vendorProgram} = request
  const mode = SANDBOXED_MODES[request.permissionMode]

  const denied = hiddenFolders.filter(
    folder => !isAtOrUnder(folder, vendorProgram.configDir)
  )

  return {
    sandbox: probed.available
      ? sandboxOf(request, user, mode.autoAllowBashIfSandboxed)
      : {enabled: false},
    permissions: {
      deny: [...credentialFolders(user), ...denied].map(folder =>
        readDenied(folder, platform)
      ),
      ask: mode.asksToLeave ? [LEAVING_THE_SANDBOX] : [],
    },
  }
}
