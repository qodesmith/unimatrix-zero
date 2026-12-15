import type {SignInRequest} from '@uz/contract/host'
import type {Manifest, VendorProgram} from '@uz/contract/manifest'
import type {DownloadProgress, ProviderId} from '@uz/contract/providers'
import type {ProgramTarget} from '@uz/vendor-program'

import {ManifestSchema, PlatformSchema} from '@uz/contract/manifest'
import {getProgramReady, removeProgram} from '@uz/vendor-program'
import {execFile} from 'node:child_process'
import {createHash} from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {promisify} from 'node:util'
import {z} from 'zod'

import devManifest from './dev-manifest.json'

export const DEV_MANIFEST: Manifest = ManifestSchema.parse(devManifest)

/** What the pinned `git` reports: a dugite-native rebuild is pinned as 2.56.0-2. */
export const DEV_GIT_VERSION = DEV_MANIFEST.vendorPrograms.git.version.replace(
  /-\d+$/,
  ''
)

export interface Machine {
  userData: string
  platform: NodeJS.Platform
  arch: string
  glibcVersion?: string
}

const ProcessReportSchema = z.object({
  header: z.object({glibcVersionRuntime: z.string()}),
})

export function readGlibcVersion() {
  if (process.platform !== 'linux') return undefined

  const parsed = ProcessReportSchema.safeParse(process.report.getReport())

  return parsed.success ? parsed.data.header.glibcVersionRuntime : undefined
}

export function thisMachine(userData: string): Machine {
  return {
    userData,
    platform: process.platform,
    arch: process.arch,
    glibcVersion: readGlibcVersion(),
  }
}

/** Dugite-native's Linux builds need glibc 2.34 or newer (ADR 0024). */
export function needsNewerLinux({platform, glibcVersion}: Machine) {
  if (platform !== 'linux' || glibcVersion === undefined) return false

  const [major = 0, minor = 0] = glibcVersion.split('.').map(Number)

  return major < 2 || (major === 2 && minor < 34)
}

const PROGRAMS = {
  claude: 'claude',
  chatgpt: 'codex',
} as const satisfies Record<ProviderId, keyof Manifest['vendorPrograms']>

function buildFor({builds}: VendorProgram, {platform, arch}: Machine) {
  const target = PlatformSchema.safeParse(`${platform}-${arch}`)

  return target.success ? builds[target.data] : undefined
}

export function gitTargetFor(
  machine: Machine,
  manifest: Manifest = DEV_MANIFEST
): ProgramTarget | null {
  if (needsNewerLinux(machine)) return null

  const {git} = manifest.vendorPrograms
  const build = buildFor(git, machine)
  const folder = path.join(machine.userData, 'vendor', 'git', git.version)

  return build ? {path: folder, build} : null
}

export function developerFolderFor({userData, platform}: Machine) {
  return platform === 'darwin' ? path.join(userData, 'developer') : null
}

/**
 * Goes last on the `PATH` of `claude` and Codex. It holds the app's `git`
 * wrapper, so it's on `PATH` from the first session (ADR 0026).
 */
export function gitFolderFor(
  machine: Machine,
  manifest: Manifest = DEV_MANIFEST
) {
  if (!gitTargetFor(machine, manifest)) return null

  return machine.platform === 'win32' || machine.platform === 'linux'
    ? path.join(machine.userData, 'git')
    : null
}

export function adminFolderFor({userData}: Machine) {
  return path.join(userData, 'admin')
}

const HELPER_FILES = {bubblewrap: 'bwrap', socat: 'socat'} as const

/**
 * Linux: bubblewrap and socat, which Claude's Sandbox needs, in one folder per
 * version pair (ADR 0018).
 */
function helpersFor(
  {userData, platform, arch}: Machine,
  {linuxHelpers}: Manifest
): SignInRequest['helpers'] {
  const target = `${platform}-${arch}`

  if (target !== 'linux-x64' && target !== 'linux-arm64') return undefined

  const {bubblewrap, socat} = linuxHelpers

  const folder = path.join(
    userData,
    'vendor',
    'linux-helpers',
    `bubblewrap-${bubblewrap.version}-socat-${socat.version}`
  )

  return {
    folder,
    programs: (['bubblewrap', 'socat'] as const).map(name => ({
      path: path.join(folder, HELPER_FILES[name]),
      build: linuxHelpers[name].builds[target],
    })),
  }
}

/**
 * MacOS and Linux. Temp is writable inside either vendor's Sandbox (ADR 0018);
 * the name keeps two copies of the app from sharing it.
 */
export function adminAsksFolderOf(userData: string, temp: string, uid: number) {
  return path.join(temp, `uz-admin-${uid}-${path.basename(userData)}`)
}

export function adminSystemFor(machine: Machine, windowsBuilds: string) {
  return machine.platform === 'win32'
    ? {windows: {builds: windowsBuilds}}
    : {
        asks: adminAsksFolderOf(
          machine.userData,
          os.tmpdir(),
          os.userInfo().uid
        ),
      }
}

export function providersFolderOf(userData: string) {
  return path.join(userData, 'providers')
}

export function signInRequestFor(
  provider: ProviderId,
  machine: Machine,
  manifest: Manifest = DEV_MANIFEST
): SignInRequest {
  const {userData, platform} = machine
  const developerDir = developerFolderFor(machine)
  const gitFolder = gitFolderFor(machine, manifest)
  const adminFolder = adminFolderFor(machine)

  const helpers =
    provider === 'claude' ? helpersFor(machine, manifest) : undefined

  const folders = {
    configDir: path.join(providersFolderOf(userData), provider),
    ...(developerDir && {developerDir}),
    ...(gitFolder && {gitFolder}),
    adminFolder,
    ...(helpers && {helpers}),
  }

  const name = PROGRAMS[provider]
  const program = manifest.vendorPrograms[name]
  const build = buildFor(program, machine)

  if (!build) return {program: null, ...folders}

  const folder = path.join(userData, 'vendor', provider, program.version)
  const file = platform === 'win32' ? `${name}.exe` : name

  return {
    program: {path: build.archive ? folder : path.join(folder, file), build},
    ...folders,
  }
}

/**
 * `claude` keeps its sign-in in a Keychain item named after its config folder;
 * elsewhere it's a file inside that folder.
 */
function claudeKeychainItemOf(configDir: string) {
  const hash = createHash('sha256').update(configDir.normalize('NFC'))

  return `Claude Code-credentials-${hash.digest('hex').slice(0, 8)}`
}

/**
 * Its sign-in data, its configuration and every version of its vendor program.
 * Codex keeps its sign-in only in a file (ADR 0006).
 */
export async function removeProviderFiles(
  provider: ProviderId,
  machine: Pick<Machine, 'userData' | 'platform' | 'arch'>,
  deleteKeychainItem: (service: string) => Promise<void>
) {
  const configDir = path.join(providersFolderOf(machine.userData), provider)

  if (provider === 'claude' && machine.platform === 'darwin') {
    await deleteKeychainItem(claudeKeychainItemOf(configDir))
  }

  await fs.rm(configDir, {recursive: true, force: true})
  await fs.rm(path.join(machine.userData, 'vendor', provider), {
    recursive: true,
    force: true,
  })
}

/** `security` exits 44 when no item has that name: nothing to delete. */
export async function deleteKeychainItem(service: string) {
  try {
    await promisify(execFile)('/usr/bin/security', [
      'delete-generic-password',
      '-s',
      service,
    ])
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 44) return

    throw error
  }
}

/** Deletes the copy in place first, whatever state it's in. */
export async function* downloadAgain(
  target: ProgramTarget | null,
  signal: AbortSignal
): AsyncGenerator<DownloadProgress> {
  if (!target) throw new Error('This version has no program to download.')

  await removeProgram(target)
  yield* getProgramReady(target, {signal})
}
