import type {SignInRequest} from '@uz/contract/host'
import type {Manifest, VendorProgram} from '@uz/contract/manifest'
import type {DownloadProgress, ProviderId} from '@uz/contract/providers'
import type {ProgramTarget} from '@uz/vendor-program'

import {ManifestSchema, PlatformSchema} from '@uz/contract/manifest'
import {getProgramReady, removeProgram} from '@uz/vendor-program'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {z} from 'zod'

import devManifest from './dev-manifest.json'

export const DEV_MANIFEST: Manifest = ManifestSchema.parse(devManifest)

export const DEV_GIT_VERSION = DEV_MANIFEST.vendorPrograms.git.version.replace(
  /-\d+$/,
  ''
)

export interface Machine {
  userData: string
  platform: NodeJS.Platform
  arch: string
  glibcVersion?: string
  developerCopies?: Partial<Record<ProviderId, string>>
}

/** The programs and helpers a bundle lists in the manifest. */
export type ProgramList = Pick<Manifest, 'vendorPrograms' | 'linuxHelpers'>

const ProcessReportSchema = z.object({
  header: z.object({glibcVersionRuntime: z.string()}),
})

export function readGlibcVersion() {
  if (process.platform !== 'linux') return undefined

  const parsed = ProcessReportSchema.safeParse(process.report.getReport())

  return parsed.success ? parsed.data.header.glibcVersionRuntime : undefined
}

function developerCopiesIn({
  UZ_CLAUDE_PROGRAM: claude,
  UZ_CODEX_PROGRAM: chatgpt,
}: NodeJS.ProcessEnv): Machine['developerCopies'] {
  return {...(claude && {claude}), ...(chatgpt && {chatgpt})}
}

export function thisMachine(userData: string): Machine {
  return {
    userData,
    platform: process.platform,
    arch: process.arch,
    glibcVersion: readGlibcVersion(),
    developerCopies: developerCopiesIn(process.env),
  }
}

export function needsNewerLinux({platform, glibcVersion}: Machine) {
  if (platform !== 'linux' || glibcVersion === undefined) return false

  const [major = 0, minor = 0] = glibcVersion.split('.').map(Number)

  return major < 2 || (major === 2 && minor < 34)
}

const PROGRAMS = {
  claude: 'claude',
  chatgpt: 'codex',
} as const satisfies Record<ProviderId, keyof Manifest['vendorPrograms']>

export function vendorVersionFor(
  provider: ProviderId,
  manifest: ProgramList = DEV_MANIFEST
) {
  return manifest.vendorPrograms[PROGRAMS[provider]].version
}

function buildFor({builds}: VendorProgram, {platform, arch}: Machine) {
  const target = PlatformSchema.safeParse(`${platform}-${arch}`)

  return target.success ? builds[target.data] : undefined
}

export function gitTargetFor(
  machine: Machine,
  manifest: ProgramList = DEV_MANIFEST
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

export function gitFolderFor(
  machine: Machine,
  manifest: ProgramList = DEV_MANIFEST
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

function linuxHelpersFolder({bubblewrap, socat}: ProgramList['linuxHelpers']) {
  return `bubblewrap-${bubblewrap.version}-socat-${socat.version}`
}

function helpersFor(
  {userData, platform, arch}: Machine,
  {linuxHelpers}: ProgramList
): SignInRequest['helpers'] {
  const target = `${platform}-${arch}`

  if (target !== 'linux-x64' && target !== 'linux-arm64') return undefined

  const folder = path.join(
    userData,
    'vendor',
    'linux-helpers',
    linuxHelpersFolder(linuxHelpers)
  )

  return {
    folder,
    programs: (['bubblewrap', 'socat'] as const).map(name => ({
      path: path.join(folder, HELPER_FILES[name]),
      build: linuxHelpers[name].builds[target],
    })),
  }
}

export function adminAsksFolderOf(userData: string, temp: string, uid: number) {
  return path.join(temp, `uz-admin-${uid}-${path.basename(userData)}`)
}

export function adminSystemFor(machine: Machine, windowsBuilds: string) {
  return machine.platform === 'win32'
    ? {windows: {builds: windowsBuilds, arch: machine.arch}}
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
  manifest: ProgramList = DEV_MANIFEST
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

  const developerCopy = machine.developerCopies?.[provider]

  if (developerCopy !== undefined) {
    return {
      program: {path: developerCopy, build, developerCopy: true},
      ...folders,
    }
  }

  const folder = path.join(userData, 'vendor', provider, program.version)
  const file = platform === 'win32' ? `${name}.exe` : name

  return {
    program: {path: build.archive ? folder : path.join(folder, file), build},
    ...folders,
  }
}

export async function removeProviderFiles(
  provider: ProviderId,
  userData: string
) {
  for (const folder of [
    path.join(providersFolderOf(userData), provider),
    path.join(userData, 'vendor', provider),
  ]) {
    await fs.rm(folder, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 200,
    })
  }
}

export function programsFor(
  providers: ProviderId[],
  machine: Machine,
  list: ProgramList
): ProgramTarget[] {
  const programs = [gitTargetFor(machine, list)]

  for (const provider of providers) {
    const {program, helpers} = signInRequestFor(provider, machine, list)
    programs.push(program, ...(helpers?.programs ?? []))
  }

  return programs.filter(target => target !== null)
}

export async function removeOldPrograms(
  {userData}: Pick<Machine, 'userData'>,
  {vendorPrograms, linuxHelpers}: ProgramList = DEV_MANIFEST
) {
  const current = {
    claude: vendorPrograms.claude.version,
    chatgpt: vendorPrograms.codex.version,
    git: vendorPrograms.git.version,
    'linux-helpers': linuxHelpersFolder(linuxHelpers),
  }

  for (const [program, version] of Object.entries(current)) {
    const folder = path.join(userData, 'vendor', program)

    const kept = new Set(
      ['', '.sha256', '.download', '.unpack'].map(ending => version + ending)
    )

    const names = await fs.readdir(folder).catch(() => [])

    for (const name of names.filter(found => !kept.has(found))) {
      await fs.rm(path.join(folder, name), {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 200,
      })
    }
  }
}

export async function* downloadAgain(
  target: ProgramTarget | null,
  signal: AbortSignal
): AsyncGenerator<DownloadProgress> {
  if (!target) throw new Error('This version has no program to download.')

  await removeProgram(target)
  yield* getProgramReady(target, {signal})
}
