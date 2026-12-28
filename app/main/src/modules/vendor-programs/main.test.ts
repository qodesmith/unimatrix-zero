import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {
  adminAsksFolderOf,
  DEV_MANIFEST,
  gitTargetFor,
  needsNewerLinux,
  programsFor,
  readGlibcVersion,
  removeOldPrograms,
  removeProviderFiles,
  signInRequestFor,
} from './main'

const userData = path.join('/data', 'unimatrix-zero')

const claudeVersion = DEV_MANIFEST.vendorPrograms.claude.version
const codexVersion = DEV_MANIFEST.vendorPrograms.codex.version

it('puts the exact Claude build under userData, beside its own configuration and, on a Mac, the app’s developer folder', () => {
  const request = signInRequestFor('claude', {
    userData,
    platform: 'darwin',
    arch: 'arm64',
  })

  expect(request).toEqual({
    program: {
      path: path.join(userData, 'vendor', 'claude', claudeVersion, 'claude'),
      build: DEV_MANIFEST.vendorPrograms.claude.builds['darwin-arm64'],
    },
    configDir: path.join(userData, 'providers', 'claude'),
    developerDir: path.join(userData, 'developer'),
    adminFolder: path.join(userData, 'admin'),
  })
})

it('names the Windows build claude.exe', () => {
  const request = signInRequestFor('claude', {
    userData,
    platform: 'win32',
    arch: 'x64',
  })

  expect(request.program?.path).toBe(
    path.join(userData, 'vendor', 'claude', claudeVersion, 'claude.exe')
  )
  expect(request.program?.build.url).toMatch(/win32-x64\/claude\.exe$/)
})

it('puts the Codex folder for ChatGPT under userData, beside its own configuration and the folder of the app’s git wrapper, with no developer folder off a Mac', () => {
  const request = signInRequestFor('chatgpt', {
    userData,
    platform: 'linux',
    arch: 'x64',
  })

  expect(request).toEqual({
    program: {
      path: path.join(userData, 'vendor', 'chatgpt', codexVersion),
      build: DEV_MANIFEST.vendorPrograms.codex.builds['linux-x64'],
    },
    configDir: path.join(userData, 'providers', 'chatgpt'),
    gitFolder: path.join(userData, 'git'),
    adminFolder: path.join(userData, 'admin'),
  })
})

it('names the app’s bubblewrap and socat for this Linux’s architecture to Claude, in one folder per version pair, which Codex and the other platforms don’t need', () => {
  const {bubblewrap, socat} = DEV_MANIFEST.linuxHelpers

  const folder = path.join(
    userData,
    'vendor',
    'linux-helpers',
    `bubblewrap-${bubblewrap.version}-socat-${socat.version}`
  )

  expect(
    signInRequestFor('claude', {userData, platform: 'linux', arch: 'x64'})
      .helpers
  ).toEqual({
    folder,
    programs: [
      {
        path: path.join(folder, 'bwrap'),
        build: bubblewrap.builds['linux-x64'],
      },
      {path: path.join(folder, 'socat'), build: socat.builds['linux-x64']},
    ],
  })

  const linux = {userData, platform: 'linux', arch: 'arm64'} as const

  expect(signInRequestFor('chatgpt', linux)).not.toHaveProperty('helpers')

  for (const platform of ['darwin', 'win32'] as const) {
    expect(
      signInRequestFor('claude', {userData, platform, arch: 'arm64'})
    ).not.toHaveProperty('helpers')
  }
})

it('puts the app’s own git under userData, with the other vendor programs, as the folder it unpacks to', () => {
  const target = gitTargetFor({userData, platform: 'win32', arch: 'x64'})

  expect(target?.path).toBe(
    path.join(
      userData,
      'vendor',
      'git',
      DEV_MANIFEST.vendorPrograms.git.version
    )
  )
  expect(target?.build.url).toMatch(/windows-x64\.tar\.gz$/)
})

it('has no git for a machine the manifest does not name', () => {
  expect(gitTargetFor({userData, platform: 'freebsd', arch: 'x64'})).toBeNull()
})

it('names a folder in userData, not the build’s own, as the app’s git folder on Windows and Linux', () => {
  for (const platform of ['win32', 'linux'] as const) {
    const machine = {userData, platform, arch: 'x64'}

    expect(signInRequestFor('claude', machine).gitFolder).toBe(
      path.join(userData, 'git')
    )
  }
})

it('has no git on Linux older than glibc 2.34, which the build needs, so nothing downloads and no folder goes on PATH', () => {
  for (const glibcVersion of ['2.31', '2.33', '1.99']) {
    const machine = {
      userData,
      platform: 'linux' as const,
      arch: 'x64',
      glibcVersion,
    }

    expect(needsNewerLinux(machine)).toBe(true)
    expect(gitTargetFor(machine)).toBeNull()
    expect(signInRequestFor('chatgpt', machine)).not.toHaveProperty('gitFolder')
  }

  for (const glibcVersion of ['2.34', '2.39', '3.0', undefined]) {
    const machine = {
      userData,
      platform: 'linux' as const,
      arch: 'x64',
      glibcVersion,
    }

    expect(needsNewerLinux(machine)).toBe(false)
    expect(gitTargetFor(machine)).not.toBeNull()
  }
})

it.runIf(process.platform === 'linux')(
  'reads the C library’s version on Linux',
  () => {
    expect(readGlibcVersion()).toMatch(/^\d+\.\d+$/)
  }
)

it.skipIf(process.platform === 'linux')(
  'reads no C library version off Linux, and builds no report to look',
  () => {
    const getReport = vi.spyOn(process.report, 'getReport')

    expect(readGlibcVersion()).toBeUndefined()
    expect(getReport).not.toHaveBeenCalled()
  }
)

it('names the folder that holds uz-admin on every system', () => {
  for (const platform of ['darwin', 'linux', 'win32'] as const) {
    expect(
      signInRequestFor('claude', {userData, arch: 'arm64', platform})
        .adminFolder
    ).toBe(path.join(userData, 'admin'))
  }
})

it('keeps uz-admin’s asks in the temp folder, apart for each user and each copy of the app’s data', () => {
  const temp = path.join('/tmp')
  const asks = adminAsksFolderOf(userData, temp, 501)

  expect(path.dirname(asks)).toBe(temp)
  expect(adminAsksFolderOf(userData, temp, 502)).not.toBe(asks)
  expect(adminAsksFolderOf(`${userData}-dev`, temp, 501)).not.toBe(asks)
})

describe('removing a Provider’s files', () => {
  let dataFolder: string

  beforeEach(async () => {
    dataFolder = await fs.mkdtemp(path.join(os.tmpdir(), 'uz-remove-'))

    for (const folder of [
      'providers/claude',
      'providers/chatgpt',
      'vendor/claude/2.1.307',
      'vendor/chatgpt/0.163.0',
    ]) {
      await fs.mkdir(path.join(dataFolder, folder), {recursive: true})
      await fs.writeFile(path.join(dataFolder, folder, 'file'), 'x')
    }
  })

  afterEach(async () => {
    await fs.rm(dataFolder, {recursive: true, force: true})
  })

  it('deletes its configuration and every version of its program, and nothing of the other Provider', async () => {
    await removeProviderFiles('chatgpt', dataFolder)

    expect(await fs.readdir(path.join(dataFolder, 'providers'))).toEqual([
      'claude',
    ])
    expect(await fs.readdir(path.join(dataFolder, 'vendor'))).toEqual([
      'claude',
    ])
  })

  it('deletes nothing once there is nothing left', async () => {
    await removeProviderFiles('claude', dataFolder)

    await expect(
      removeProviderFiles('claude', dataFolder)
    ).resolves.toBeUndefined()
  })
})

describe('moving to another bundle’s programs', () => {
  let folder: string

  beforeEach(async () => {
    folder = await fs.mkdtemp(path.join(os.tmpdir(), 'uz-old-programs-'))
  })

  afterEach(async () => {
    await fs.rm(folder, {recursive: true, force: true})
  })

  it('deletes every other version, and keeps this one, its note and a download under way', async () => {
    const vendor = path.join(folder, 'vendor')
    const gitVersion = DEV_MANIFEST.vendorPrograms.git.version

    const kept = [
      path.join(vendor, 'chatgpt', codexVersion),
      path.join(vendor, 'chatgpt', `${codexVersion}.sha256`),
      path.join(vendor, 'claude', claudeVersion),
      path.join(vendor, 'git', `${gitVersion}.download`),
    ]

    const old = [
      path.join(vendor, 'chatgpt', '0.0.1'),
      path.join(vendor, 'chatgpt', '0.0.1.sha256'),
      path.join(vendor, 'claude', '0.0.1'),
      path.join(vendor, 'linux-helpers', 'bubblewrap-0-socat-0'),
    ]

    for (const place of [...kept, ...old]) {
      await fs.mkdir(place, {recursive: true})
    }

    await removeOldPrograms({userData: folder})

    const left = await fs.readdir(vendor, {recursive: true})
    expect(
      left
        .filter(name => name.includes(path.sep))
        .map(name => path.join(vendor, name))
        .toSorted()
    ).toEqual(kept.toSorted())
  })

  it('gets git and only the connected Providers’ programs', () => {
    const machine = {userData, platform: 'darwin', arch: 'arm64'} as const

    expect(
      programsFor(['claude'], machine, DEV_MANIFEST).map(target => target.path)
    ).toEqual([
      gitTargetFor(machine)?.path,
      signInRequestFor('claude', machine).program?.path,
    ])
  })

  it('runs a developer’s own copy in place of the app’s', () => {
    const {program} = signInRequestFor('claude', {
      userData,
      platform: 'darwin',
      arch: 'arm64',
      developerCopies: {claude: '/work/claude'},
    })

    expect(program).toMatchObject({path: '/work/claude', developerCopy: true})
  })
})
