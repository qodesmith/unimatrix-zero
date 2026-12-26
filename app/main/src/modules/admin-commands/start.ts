import type {UnixAdminDeps} from './unix'

import {randomUUID} from 'node:crypto'

import {runAsAdmin, SUDO} from './as-admin'
import {writeUnixClient} from './client'
import {createUnixAdmin} from './unix'
import {
  admitMxcToPipe,
  createWindowsAdmin,
  elevateHelper,
  shippedAdminExe,
  writeWindowsAdmin,
} from './windows'

export interface AdminStart extends Pick<
  UnixAdminDeps,
  'ask' | 'replyAt' | 'recordError'
> {
  folder: string
  system: {asks: string} | {windows: {builds: string; arch: string}}
}

async function wait(ms: number) {
  return new Promise<void>(resolve => {
    setTimeout(resolve, ms)
  })
}

function startUnix(
  {folder, ask, replyAt, recordError}: AdminStart,
  asks: string
) {
  const admin = createUnixAdmin({
    asks,
    ask,
    replyAt,
    run: async run => runAsAdmin(SUDO, run),
    newMark: randomUUID,
    wait,
    now: Date.now,
    recordError,
  })

  admin.start()

  try {
    writeUnixClient(folder, asks)
  } catch (error) {
    process.stderr.write(`uz-admin wasn't written: ${String(error)}\n`)
  }

  return admin
}

function startWindows(
  {folder, ask, replyAt}: AdminStart,
  {builds, arch}: {builds: string; arch: string}
) {
  const pipe = String.raw`\\.\pipe\uz-admin-${randomUUID()}`
  // The copy the AI's commands run sits where they can replace it, so UAC is
  // asked for the one the app shipped.
  const shipped = shippedAdminExe(builds, arch)

  writeWindowsAdmin(folder, shipped, pipe)

  const admin = createWindowsAdmin({
    ask,
    replyAt,
    pipe,
    elevate: async nonce => elevateHelper(shipped, pipe, nonce),
    admitMxc: async name =>
      admitMxcToPipe(shipped, name).catch((error: Error) => {
        process.stderr.write(
          `commands under MXC can't reach uz-admin: ${error.message}\n`
        )
      }),
    newNonce: randomUUID,
    wait,
  })

  admin.start().catch((error: Error) => {
    process.stderr.write(`uz-admin can't reach the app: ${error.message}\n`)
  })

  return admin
}

/** Before any host starts, so the first admin command finds the app ready. */
export function startAdminCommands(start: AdminStart) {
  const admin =
    'asks' in start.system
      ? startUnix(start, start.system.asks)
      : startWindows(start, start.system.windows)

  return {
    stop() {
      admin.stop()
    },
  }
}
