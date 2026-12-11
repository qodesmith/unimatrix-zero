import type {
  ProviderDriver,
  SandboxProbed,
  SignInRequest,
} from '@uz/contract/host'
import type {PermissionMode} from '@uz/contract/permissions'
import type {
  SandboxAvailability,
  SandboxOffReason,
} from '@uz/contract/providers'
import type {ProgramTarget} from '@uz/vendor-program'

import {getProgramReady} from '@uz/vendor-program'
import {execFile} from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import {posix} from 'node:path'
import {z} from 'zod'

export interface ProbeDeps {
  platform: NodeJS.Platform
  succeeds: (file: string, args: string[]) => Promise<boolean>
  isExecutable: (file: string) => Promise<boolean>
  /** What `--help` prints, on either stream; empty when it couldn't run. */
  helpText: (file: string) => Promise<string>
  /** False when one couldn't be downloaded. */
  downloadMissing: (targets: ProgramTarget[]) => Promise<boolean>
  readText: (file: string) => Promise<string | null>
  windowsBuild: () => Promise<WindowsBuild | null>
  windowsDrives: () => Promise<WindowsDrive[] | null>
}

export interface WindowsBuild {
  build: number
  revision: number
  server: boolean
}

/** `Win32_LogicalDisk`'s drive types. */
const NETWORK_DRIVE = 4
const DISC_DRIVE = 5

const WindowsDriveSchema = z.object({
  DeviceID: z.string(),
  DriveType: z.int(),
  /** Null for a drive with nothing in it, such as a disc drive with no disc. */
  Size: z.number().nullable(),
})

export type WindowsDrive = z.infer<typeof WindowsDriveSchema>

/**
 * Codex lets MXC read every drive letter, and MXC refuses a profile that
 * denies any path once it can't open one of them (ADR 0018).
 */
function outOfReach({DriveType, Size}: WindowsDrive) {
  return (
    DriveType === NETWORK_DRIVE || (DriveType === DISC_DRIVE && Size !== null)
  )
}

const AVAILABLE: SandboxAvailability = {available: true}

// Neither vendor notices that bubblewrap can't run: every command fails with
// `setting up uid map: Permission denied` instead (ADR 0018).
const BWRAP_PROBE = ['--unshare-user', '--ro-bind', '/', '/', 'true']

const APPARMOR_USERNS = '/proc/sys/kernel/apparmor_restrict_unprivileged_userns'

/** Windows 11 24H2 and 25H2: the builds where ChatGPT desktop prefers MXC. */
const MXC_FIRST_REVISION = new Map([
  [26100, 9278],
  [26200, 9278],
])

const LATEST_MXC_BUILD = 26200

const WINDOWS_11 = 22000

function withoutMxc({build, server}: WindowsBuild): SandboxOffReason {
  if (server) return 'not-on-this-platform'

  return build < WINDOWS_11 ? 'update-to-windows-11' : 'update-windows'
}

function hasMxc({build, revision}: WindowsBuild) {
  if (build > LATEST_MXC_BUILD) return true

  const from = MXC_FIRST_REVISION.get(build)

  return from !== undefined && revision >= from
}

async function probeBubblewrap(
  bwrap: string,
  deps: ProbeDeps
): Promise<SandboxAvailability> {
  if (await deps.succeeds(bwrap, BWRAP_PROBE)) return AVAILABLE

  const restricted = (await deps.readText(APPARMOR_USERNS))?.trim() === '1'

  return {
    available: false,
    reason: restricted ? 'blocked-by-apparmor' : 'blocked',
  }
}

export async function probeClaudeSandbox(
  {helpers}: Pick<SignInRequest, 'helpers'>,
  deps: ProbeDeps
): Promise<SandboxAvailability> {
  if (deps.platform === 'darwin') return AVAILABLE

  if (deps.platform !== 'linux') {
    return {available: false, reason: 'not-on-this-platform'}
  }

  const missing: SandboxAvailability = {
    available: false,
    reason: 'helpers-missing',
  }

  if (!helpers || !(await deps.downloadMissing(helpers.programs))) {
    return missing
  }

  const bwrap = posix.join(helpers.folder, 'bwrap')
  const socat = posix.join(helpers.folder, 'socat')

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
  for (const folder of (searchPath ?? '').split(posix.delimiter)) {
    const file = posix.join(folder, name)

    if (folder !== '' && (await deps.isExecutable(file))) return file
  }

  return null
}

async function probeMxc(deps: ProbeDeps): Promise<SandboxAvailability> {
  const build = await deps.windowsBuild()

  // A build it couldn't read is no reason to tell the user to update Windows.
  if (!build) return {available: false, reason: 'blocked'}

  if (!hasMxc(build)) return {available: false, reason: withoutMxc(build)}

  const drives = await deps.windowsDrives()

  if (!drives) return {available: false, reason: 'blocked'}

  if (drives.some(outOfReach)) {
    return {available: false, reason: 'drive-out-of-reach'}
  }

  const emptyDrives = drives.flatMap(drive =>
    drive.Size === null ? [drive.DeviceID] : []
  )

  return emptyDrives.length === 0 ? AVAILABLE : {available: true, emptyDrives}
}

/** Codex keeps the first `bwrap` on its `PATH` only when its help lists both. */
const CODEX_BWRAP_FLAGS = ['--as-pid-1', '--perms']

/** The `bwrap` Codex runs, so the probe runs that one too. */
async function codexBwrap(
  programPath: string,
  searchPath: string | undefined,
  deps: ProbeDeps
) {
  const onPath = await firstOnPath('bwrap', searchPath, deps)

  if (onPath) {
    const help = await deps.helpText(onPath)

    if (CODEX_BWRAP_FLAGS.every(flag => help.includes(flag))) return onPath
  }

  const own = posix.join(programPath, 'codex-resources', 'bwrap')

  return (await deps.isExecutable(own)) ? own : null
}

export async function probeCodexSandbox(
  {program}: Pick<SignInRequest, 'program'>,
  searchPath: string | undefined,
  deps: ProbeDeps
): Promise<SandboxAvailability> {
  if (deps.platform === 'darwin') return AVAILABLE

  if (deps.platform === 'win32') return probeMxc(deps)

  if (deps.platform !== 'linux' || !program) {
    return {available: false, reason: 'not-on-this-platform'}
  }

  const bwrap = await codexBwrap(program.path, searchPath, deps)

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

async function helpText(file: string) {
  return new Promise<string>(resolve => {
    execFile(
      file,
      ['--help'],
      {timeout: 10_000, windowsHide: true},
      (_error, stdout, stderr) => {
        resolve(stdout + stderr)
      }
    )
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

async function readyAll(targets: ProgramTarget[]) {
  try {
    for (const target of targets) {
      const signal = AbortSignal.timeout(120_000)

      for await (const _progress of getProgramReady(target, {signal}));
    }

    return true
  } catch {
    return false
  }
}

const downloading = new Map<string, Promise<boolean>>()

/**
 * Main's probe and each session's can overlap, and two downloads of one helper
 * delete each other's file, so a probe joins the one already running.
 */
async function downloadMissing(targets: ProgramTarget[]) {
  const key = targets.map(target => target.path).join('\0')
  let running = downloading.get(key)

  if (!running) {
    running = readyAll(targets).finally(() => downloading.delete(key))
    downloading.set(key, running)
  }

  return running
}

async function readText(file: string) {
  return fs.readFile(file, 'utf8').catch(() => null)
}

/** A value line of `reg query`: its name, type and data, four spaces apart. */
const REG_VALUE = /^ {4}(.+?) {4}REG_\w+ {4}(.*)$/

const CurrentVersionSchema = z.object({
  UBR: z
    .string()
    .regex(/^0x[0-9a-f]+$/i)
    .transform(hex => Number.parseInt(hex, 16)),
  /** `Client`, or `Server` or `Server Core` on Windows Server. */
  InstallationType: z.string(),
})

function regValues(stdout: string) {
  return Object.fromEntries(
    stdout.split(/\r?\n/).flatMap(line => {
      const value = REG_VALUE.exec(line)

      return value ? [[value[1], value[2]]] : []
    })
  )
}

/**
 * `os.release()` stops at the build; the revision, and whether it's Windows
 * Server, are only in the registry.
 */
async function readWindowsBuild(): Promise<WindowsBuild | null> {
  const build = Number(os.release().split('.')[2])

  return new Promise(resolve => {
    execFile(
      'reg',
      ['query', String.raw`HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion`],
      {timeout: 10_000, windowsHide: true},
      (error, stdout) => {
        const parsed = CurrentVersionSchema.safeParse(regValues(stdout))

        resolve(
          error || !parsed.success || !Number.isInteger(build)
            ? null
            : {
                build,
                revision: parsed.data.UBR,
                server: parsed.data.InstallationType.includes('Server'),
              }
        )
      }
    )
  })
}

const DRIVES = [
  '-NoProfile',
  '-NonInteractive',
  '-Command',
  // Windows PowerShell 5.1 has no `-AsArray`; `-InputObject` keeps one drive a list.
  'ConvertTo-Json -Compress -InputObject @(Get-CimInstance Win32_LogicalDisk | Select-Object DeviceID, DriveType, Size)',
]

/** A drive can be mapped or a disc put in at any time, so each probe reads them. */
async function readWindowsDrives(): Promise<WindowsDrive[] | null> {
  return new Promise(resolve => {
    execFile(
      'powershell.exe',
      DRIVES,
      {timeout: 20_000, windowsHide: true},
      (error, stdout) => {
        const parsed = z
          .string()
          .transform((text, context) => {
            try {
              return JSON.parse(text)
            } catch {
              context.addIssue({code: 'custom', message: 'Not JSON.'})

              return z.NEVER
            }
          })
          .pipe(z.array(WindowsDriveSchema))
          .safeParse(stdout)

        resolve(!error && parsed.success ? parsed.data : null)
      }
    )
  })
}

let buildRead: Promise<WindowsBuild | null> | null = null

/**
 * The build changes only across a restart of Windows, so the host reads it
 * once; a failed read is tried again.
 */
async function windowsBuild() {
  buildRead ??= readWindowsBuild()

  const build = await buildRead

  if (!build) buildRead = null

  return build
}

export function probeDeps(platform: NodeJS.Platform): ProbeDeps {
  return {
    platform,
    succeeds,
    isExecutable,
    helpText,
    downloadMissing,
    readText,
    windowsBuild,
    windowsDrives: readWindowsDrives,
  }
}

/** Each probe's result reaches every listener, so the Settings line follows it. */
export function createProbeFeed(
  probe: (vendorProgram: SignInRequest) => Promise<SandboxAvailability>
) {
  const listeners = new Set<(probed: SandboxProbed) => void>()

  return {
    probeSandbox: async (
      vendorProgram: SignInRequest,
      replyMode?: PermissionMode
    ) => {
      const sandbox = await probe(vendorProgram)

      for (const listener of listeners) listener({sandbox, replyMode})

      return sandbox
    },
    onSandboxProbed: (listener: (probed: SandboxProbed) => void) => {
      listeners.add(listener)
    },
  } satisfies Pick<ProviderDriver, 'probeSandbox' | 'onSandboxProbed'>
}
