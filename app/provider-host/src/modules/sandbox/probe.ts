import type {SignInRequest} from '@uz/contract/host'
import type {Sandbox} from '@uz/contract/providers'

import {execFile} from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

export interface ProbeDeps {
  platform: NodeJS.Platform
  /** Resolves true when the program exits 0. */
  succeeds: (file: string, args: string[]) => Promise<boolean>
  isExecutable: (file: string) => Promise<boolean>
  readText: (file: string) => Promise<string | null>
  windowsBuild: () => Promise<WindowsBuild | null>
}

export interface WindowsBuild {
  build: number
  revision: number
}

const AVAILABLE: Sandbox = {available: true}

// Neither vendor notices that bubblewrap can't run: every command fails with
// `No permissions to create new namespace` instead (ADR 0018).
const BWRAP_PROBE = ['--unshare-user', '--ro-bind', '/', '/', 'true']

const APPARMOR_USERNS = '/proc/sys/kernel/apparmor_restrict_unprivileged_userns'

/** Windows 11 24H2 and 25H2: the builds where ChatGPT desktop prefers MXC. */
const MXC_FROM = new Map([
  [26100, 9278],
  [26200, 9278],
])

const LATEST_MXC_BUILD = 26200

function hasMxc({build, revision}: WindowsBuild) {
  if (build > LATEST_MXC_BUILD) return true

  const from = MXC_FROM.get(build)

  return from !== undefined && revision >= from
}

async function probeBubblewrap(
  bwrap: string,
  deps: ProbeDeps
): Promise<Sandbox> {
  if (await deps.succeeds(bwrap, BWRAP_PROBE)) return AVAILABLE

  const restricted = (await deps.readText(APPARMOR_USERNS))?.trim() === '1'

  return {
    available: false,
    reason: restricted ? 'blocked-by-apparmor' : 'blocked',
  }
}

export async function probeClaudeSandbox(
  {helpersFolder}: Pick<SignInRequest, 'helpersFolder'>,
  deps: ProbeDeps
): Promise<Sandbox> {
  if (deps.platform === 'darwin') return AVAILABLE

  if (deps.platform !== 'linux') {
    return {available: false, reason: 'none-here'}
  }

  const missing: Sandbox = {available: false, reason: 'helpers-missing'}

  if (helpersFolder === undefined) return missing

  const bwrap = path.join(helpersFolder, 'bwrap')
  const socat = path.join(helpersFolder, 'socat')

  if (!(await deps.isExecutable(bwrap)) || !(await deps.isExecutable(socat))) {
    return missing
  }

  return probeBubblewrap(bwrap, deps)
}

async function firstOnPath(
  name: string,
  searchPath: string | undefined,
  deps: ProbeDeps
) {
  for (const folder of (searchPath ?? '').split(path.delimiter)) {
    const file = path.join(folder, name)

    if (folder !== '' && (await deps.isExecutable(file))) return file
  }

  return null
}

/**
 * Codex runs the `bwrap` on its `PATH` before the one in its own folder, so the
 * probe runs that one too.
 */
export async function probeCodexSandbox(
  {program}: Pick<SignInRequest, 'program'>,
  searchPath: string | undefined,
  deps: ProbeDeps
): Promise<Sandbox> {
  if (deps.platform === 'darwin') return AVAILABLE

  if (deps.platform === 'win32') {
    const build = await deps.windowsBuild()

    return build && hasMxc(build)
      ? AVAILABLE
      : {available: false, reason: 'update-windows'}
  }

  if (deps.platform !== 'linux' || !program) {
    return {available: false, reason: 'none-here'}
  }

  const own = path.join(program.path, 'codex-resources', 'bwrap')

  const bwrap =
    (await firstOnPath('bwrap', searchPath, deps)) ??
    ((await deps.isExecutable(own)) ? own : null)

  if (!bwrap) return {available: false, reason: 'helpers-missing'}

  return probeBubblewrap(bwrap, deps)
}

async function succeeds(file: string, args: string[]) {
  return new Promise<boolean>(resolve => {
    execFile(file, args, {timeout: 10_000, windowsHide: true}, error => {
      resolve(error === null)
    })
  })
}

async function isExecutable(file: string) {
  try {
    await fs.access(file, fs.constants.X_OK)

    return true
  } catch {
    return false
  }
}

async function readText(file: string) {
  return fs.readFile(file, 'utf8').catch(() => null)
}

const UBR = /\bUBR\s+REG_DWORD\s+0x([0-9a-f]+)/i

/** `os.release()` stops at the build; the revision is only in the registry. */
async function readWindowsBuild(): Promise<WindowsBuild | null> {
  const build = Number(os.release().split('.')[2])

  return new Promise(resolve => {
    execFile(
      'reg',
      [
        'query',
        String.raw`HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion`,
        '/v',
        'UBR',
      ],
      {timeout: 10_000, windowsHide: true},
      (error, stdout) => {
        const revision = UBR.exec(stdout)?.[1]

        resolve(
          error || revision === undefined || !Number.isInteger(build)
            ? null
            : {build, revision: Number.parseInt(revision, 16)}
        )
      }
    )
  })
}

export function probeDeps(platform: NodeJS.Platform): ProbeDeps {
  let windows: Promise<WindowsBuild | null> | null = null

  return {
    platform,
    succeeds,
    isExecutable,
    readText,
    // The build changes only across a restart of Windows.
    windowsBuild: async () => (windows ??= readWindowsBuild()),
  }
}
