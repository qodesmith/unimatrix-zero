import type {AdminCommandsDeps} from './sudo'

import {randomUUID} from 'node:crypto'
import path from 'node:path'

import {
  commandLineOf,
  forgetSudoPassword,
  inspectProcess,
  isRunning,
} from './processes'
import {createAdminCommands} from './sudo'
import {
  WINDOWS_ADMIN_PROGRAM,
  createWindowsAdmin,
  elevateHelper,
  shippedAdminExe,
  writeWindowsAdmin,
} from './windows'

export interface AdminStart extends Pick<AdminCommandsDeps, 'ask' | 'replyAt'> {
  platform: NodeJS.Platform
  arch: string
  /** MacOS and Linux: where the `sudo` helper and its asks live. */
  asks: {folder: string; token: string} | null
  /** Windows: where `uz-admin.exe` goes, and the builds it is copied from. */
  windows: {folder: string; builds: string} | null
}

async function wait(ms: number) {
  return new Promise<void>(resolve => {
    setTimeout(resolve, ms)
  })
}

function startSudoHelper({asks, platform, ask, replyAt}: AdminStart) {
  if (!asks) return null

  const commands = createAdminCommands({
    ...asks,
    platform,
    ask,
    replyAt,
    inspect: inspectProcess,
    commandLineOf,
    isRunning,
    forget: forgetSudoPassword,
    wait,
  })

  commands.start()

  return commands
}

function startWindowsHelper({windows, arch, ask, replyAt}: AdminStart) {
  if (!windows) return null

  const pipe = String.raw`\\.\pipe\uz-admin-${randomUUID()}`
  const program = path.join(windows.folder, WINDOWS_ADMIN_PROGRAM)

  writeWindowsAdmin(windows.folder, shippedAdminExe(windows.builds, arch), pipe)

  const admin = createWindowsAdmin({
    ask,
    replyAt,
    pipe,
    elevate: async nonce => elevateHelper(program, pipe, nonce),
    newNonce: randomUUID,
  })

  admin.start().catch((error: Error) => {
    process.stderr.write(`uz-admin can't reach the app: ${error.message}\n`)
  })

  return admin
}

/** Before any host starts, so the first admin command finds the app ready. */
export function startAdminCommands(start: AdminStart) {
  const sudo = startSudoHelper(start)
  const windows = startWindowsHelper(start)

  return {
    stop() {
      void sudo?.stop()
      windows?.stop()
    },
  }
}
