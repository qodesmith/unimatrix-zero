import type {ProbeDeps, WindowsBuild, WindowsDrive} from './probe'
import type {SandboxAvailability} from '@uz/contract/providers'

import {ManifestSchema} from '@uz/contract/manifest'
import {createHash} from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path, {posix} from 'node:path'
import {describe, expect, it, onTestFinished, vi} from 'vitest'

import {probeClaudeSandbox, probeCodexSandbox, probeDeps} from './probe'

const HELPERS = '/data/helpers'
const CODEX = '/data/vendor/chatgpt/0.163.0'
const APPARMOR = '/proc/sys/kernel/apparmor_restrict_unprivileged_userns'

interface Machine {
  platform?: NodeJS.Platform
  executables?: string[]
  bwrapRuns?: boolean
  bwrapHelp?: string
  apparmor?: string | null
  windows?: WindowsBuild | null
  drives?: WindowsDrive[] | null
  downloads?: boolean
}

const SYSTEM_DRIVE = {DeviceID: 'C:', DriveType: 3, Size: 66_693_623_808}

function machine({
  platform = 'linux',
  executables = [],
  bwrapRuns = true,
  bwrapHelp = '--as-pid-1 --perms',
  apparmor = null,
  windows = null,
  drives = [SYSTEM_DRIVE],
  downloads = true,
}: Machine) {
  const ran: string[][] = []
  const readied: string[] = []

  const deps: ProbeDeps = {
    platform,
    succeeds: async (file, args) => {
      ran.push([file, ...args])

      return bwrapRuns
    },
    isExecutable: async file => executables.includes(file),
    helpText: async () => bwrapHelp,
    downloadMissing: async targets => {
      readied.push(...targets.map(target => target.path))

      return downloads
    },
    readText: async file => (file === APPARMOR ? apparmor : null),
    windowsBuild: async () => windows,
    windowsDrives: async () => drives,
  }

  return {deps, ran, readied}
}

const HELPERS_PRESENT = ['bwrap', 'socat'].map(name =>
  posix.join(HELPERS, name)
)

const DOWNLOADS = {
  folder: HELPERS,
  programs: HELPERS_PRESENT.map(file => ({
    path: file,
    build: {url: 'https://example.com/helper', sha256: 'b'.repeat(64), size: 1},
  })),
}

const PROBE = ['--unshare-user', '--ro-bind', '/', '/', 'true']

describe('Claude', () => {
  it('has the Sandbox on macOS and none on Windows, without running anything', async () => {
    const mac = machine({platform: 'darwin'})
    const windows = machine({platform: 'win32'})

    expect(await probeClaudeSandbox({helpers: DOWNLOADS}, mac.deps)).toEqual({
      available: true,
    })
    expect(
      await probeClaudeSandbox({helpers: DOWNLOADS}, windows.deps)
    ).toEqual({available: false, reason: 'not-on-this-platform'})
    expect([...mac.ran, ...windows.ran]).toEqual([])
  })

  it('on Linux, gets both helpers ready, runs the app’s own bubblewrap in a new user namespace, and has the Sandbox when it can', async () => {
    const {deps, ran, readied} = machine({executables: HELPERS_PRESENT})

    expect(await probeClaudeSandbox({helpers: DOWNLOADS}, deps)).toEqual({
      available: true,
    })
    expect(readied).toEqual(HELPERS_PRESENT)
    expect(ran).toEqual([[posix.join(HELPERS, 'bwrap'), ...PROBE]])
  })

  it.each([
    ['no helpers named', undefined, HELPERS_PRESENT, true],
    ['helpers that couldn’t download', DOWNLOADS, HELPERS_PRESENT, false],
    ['no bubblewrap', DOWNLOADS, [posix.join(HELPERS, 'socat')], true],
    ['no socat', DOWNLOADS, [posix.join(HELPERS, 'bwrap')], true],
  ])(
    'on Linux with %s, has no Sandbox and runs nothing',
    async (_case, helpers, executables, downloads) => {
      const {deps, ran} = machine({executables, downloads})

      expect(await probeClaudeSandbox({helpers}, deps)).toEqual({
        available: false,
        reason: 'helpers-missing',
      })
      expect(ran).toEqual([])
    }
  )

  it('on Linux, downloads each helper once when two probes overlap, and both have the Sandbox', async () => {
    const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'uz-helpers-'))
    onTestFinished(async () => fs.rm(folder, {recursive: true, force: true}))

    const programs = ['bwrap', 'socat'].map(name => {
      const bytes = new TextEncoder().encode(name)

      return {
        path: posix.join(folder, name),
        bytes,
        build: {
          url: `https://example.com/${name}`,
          sha256: createHash('sha256').update(bytes).digest('hex'),
          size: bytes.byteLength,
        },
      }
    })

    const fetched: string[] = []

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        fetched.push(url)

        const program = programs.find(({build}) => build.url === url)

        return new Response(program?.bytes)
      })
    )
    onTestFinished(() => {
      vi.unstubAllGlobals()
    })

    const deps = {...probeDeps('linux'), succeeds: async () => true}
    const helpers = {folder, programs}

    expect(
      await Promise.all([
        probeClaudeSandbox({helpers}, deps),
        probeClaudeSandbox({helpers}, deps),
      ])
    ).toEqual([{available: true}, {available: true}])
    expect(fetched).toEqual(programs.map(({build}) => build.url))
  })

  it.each([
    ['1\n', 'blocked-by-apparmor'],
    ['0\n', 'blocked'],
    [null, 'blocked'],
  ] as const)(
    'on Linux where bubblewrap can’t run, with AppArmor’s user namespace setting %j, has no Sandbox for the reason %s',
    async (apparmor, reason) => {
      const {deps} = machine({
        executables: HELPERS_PRESENT,
        bwrapRuns: false,
        apparmor,
      })

      expect(await probeClaudeSandbox({helpers: DOWNLOADS}, deps)).toEqual({
        available: false,
        reason,
      })
    }
  )
})

const CODEX_PROGRAM = {
  program: {
    path: CODEX,
    build: {
      url: 'https://example.com/codex.tar.gz',
      sha256: 'a'.repeat(64),
      size: 1,
    },
  },
}

const OWN_BWRAP = posix.join(CODEX, 'codex-resources', 'bwrap')

const MXC_BUILD = {build: 26200, revision: 9278, server: false}

describe('Codex', () => {
  it.each([
    [{build: 26100, revision: 9277}, 'update-windows'],
    [{build: 26100, revision: 9278}, null],
    [{build: 26200, revision: 9277}, 'update-windows'],
    [{build: 26200, revision: 9278}, null],
    [{build: 26150, revision: 9999}, 'update-windows'],
    [{build: 26201, revision: 0}, null],
    [{build: 22000, revision: 0}, 'update-windows'],
    [{build: 21999, revision: 9999}, 'update-to-windows-11'],
  ])(
    'on Windows build %j, has the Sandbox, or else says which update brings it: %s',
    async (build, reason) => {
      const {deps, ran} = machine({
        platform: 'win32',
        windows: {...build, server: false},
      })

      expect(await probeCodexSandbox(CODEX_PROGRAM, undefined, deps)).toEqual(
        reason === null ? {available: true} : {available: false, reason}
      )
      expect(ran).toEqual([])
    }
  )

  it.each([
    [{build: 20348, revision: 9999}, false],
    [{build: 26100, revision: 9277}, false],
    [{build: 26100, revision: 9278}, true],
  ])(
    'on Windows Server build %j, has the Sandbox: %s, and else names no update, since none brings it',
    async (build, available) => {
      const {deps} = machine({
        platform: 'win32',
        windows: {...build, server: true},
      })

      expect(await probeCodexSandbox(CODEX_PROGRAM, undefined, deps)).toEqual(
        available ? {available} : {available, reason: 'not-on-this-platform'}
      )
    }
  )

  it('on a Windows whose build it couldn’t read, has no Sandbox, and doesn’t ask for a Windows update', async () => {
    const {deps} = machine({platform: 'win32', windows: null})

    expect(await probeCodexSandbox(CODEX_PROGRAM, undefined, deps)).toEqual({
      available: false,
      reason: 'blocked',
    })
  })

  it.each<[string, WindowsDrive[], SandboxAvailability]>([
    [
      'a network drive',
      [SYSTEM_DRIVE, {DeviceID: 'Z:', DriveType: 4, Size: 1}],
      {available: false, reason: 'drive-out-of-reach'},
    ],
    [
      'a disc in a drive',
      [SYSTEM_DRIVE, {DeviceID: 'E:', DriveType: 5, Size: 146_122_752}],
      {available: false, reason: 'drive-out-of-reach'},
    ],
    [
      'an empty CD drive and an empty card reader',
      [
        SYSTEM_DRIVE,
        {DeviceID: 'D:', DriveType: 5, Size: null},
        {DeviceID: 'F:', DriveType: 2, Size: null},
      ],
      {available: true, emptyDrives: ['D:', 'F:']},
    ],
  ])(
    'on a Windows MXC runs on, with %s, has the Sandbox only while every drive is in its reach, and names each empty one',
    async (_case, drives, want) => {
      const {deps} = machine({
        platform: 'win32',
        windows: MXC_BUILD,
        drives,
      })

      expect(await probeCodexSandbox(CODEX_PROGRAM, undefined, deps)).toEqual(
        want
      )
    }
  )

  it('on a Windows MXC runs on, whose drives it couldn’t read, has no Sandbox, and doesn’t say a drive is out of reach', async () => {
    const {deps} = machine({
      platform: 'win32',
      windows: MXC_BUILD,
      drives: null,
    })

    expect(await probeCodexSandbox(CODEX_PROGRAM, undefined, deps)).toEqual({
      available: false,
      reason: 'blocked',
    })
  })

  it('on Linux, runs the bubblewrap on Codex’s PATH, which Codex runs before its own', async () => {
    const onPath = '/usr/local/bin/bwrap'

    const {deps, ran} = machine({executables: [onPath, OWN_BWRAP]})

    expect(
      await probeCodexSandbox(
        CODEX_PROGRAM,
        ['', '/home/sam/bin', '/usr/local/bin'].join(posix.delimiter),
        deps
      )
    ).toEqual({available: true})
    expect(ran).toEqual([[onPath, ...PROBE]])
  })

  it.each([
    ['--perms', '--as-pid-1'],
    ['--as-pid-1', '--perms'],
  ])(
    'on Linux, skips a bubblewrap on PATH whose help lacks %s and runs Codex’s own, as Codex does',
    async (_missing, bwrapHelp) => {
      const {deps, ran} = machine({
        executables: ['/usr/bin/bwrap', OWN_BWRAP],
        bwrapHelp,
      })

      expect(await probeCodexSandbox(CODEX_PROGRAM, '/usr/bin', deps)).toEqual({
        available: true,
      })
      expect(ran).toEqual([[OWN_BWRAP, ...PROBE]])
    }
  )

  it('on Linux with no bubblewrap on PATH, runs Codex’s own, and has no Sandbox when it can’t run', async () => {
    const {deps, ran} = machine({
      executables: [OWN_BWRAP],
      bwrapRuns: false,
      apparmor: '1',
    })

    expect(await probeCodexSandbox(CODEX_PROGRAM, '/usr/bin', deps)).toEqual({
      available: false,
      reason: 'blocked-by-apparmor',
    })
    expect(ran).toEqual([[OWN_BWRAP, ...PROBE]])
  })

  it('on Linux with no bubblewrap at all, has no Sandbox and runs nothing', async () => {
    const {deps, ran} = machine({})

    expect(await probeCodexSandbox(CODEX_PROGRAM, '/usr/bin', deps)).toEqual({
      available: false,
      reason: 'helpers-missing',
    })
    expect(ran).toEqual([])
  })
})

const MANIFEST = path.resolve(
  import.meta.dirname,
  '../../../../main/src/modules/vendor-programs/dev-manifest.json'
)

// Only CI's Sandbox probe jobs set these, on a machine each job set up.
const expected = process.env.UZ_SANDBOX_EXPECTED
const helpersFolder = process.env.UZ_SANDBOX_HELPERS
const windowsBuild = process.env.UZ_WINDOWS_BUILD
const windowsInstallation = process.env.UZ_WINDOWS_INSTALLATION

it.runIf(process.platform === 'linux' && expected !== undefined)(
  'on this Linux machine, downloads the helpers the manifest pins, runs the app’s own bubblewrap for both Providers, Codex’s from its PATH, and finds what the job set up',
  async () => {
    const want =
      expected === 'available'
        ? {available: true}
        : {available: false, reason: expected}

    const folder = helpersFolder ?? ''

    const {bubblewrap, socat} = ManifestSchema.parse(
      JSON.parse(await fs.readFile(MANIFEST, 'utf8'))
    ).linuxHelpers

    const programs = [
      {
        path: posix.join(folder, 'bwrap'),
        build: bubblewrap.builds['linux-x64'],
      },
      {path: posix.join(folder, 'socat'), build: socat.builds['linux-x64']},
    ]

    expect(
      await probeClaudeSandbox(
        {helpers: {folder, programs}},
        probeDeps('linux')
      )
    ).toEqual(want)
    expect(
      await probeCodexSandbox(CODEX_PROGRAM, helpersFolder, probeDeps('linux'))
    ).toEqual(want)
  }
)

it.runIf(process.platform === 'win32' && windowsBuild !== undefined)(
  'on this Windows machine, reads the build, its revision and whether it’s Windows Server as PowerShell reads them, and its system drive as a fixed disk',
  async () => {
    const deps = probeDeps('win32')
    const build = await deps.windowsBuild()

    expect(build && `${build.build}.${build.revision} ${build.server}`).toBe(
      `${windowsBuild} ${windowsInstallation !== 'Client'}`
    )
    expect(await deps.windowsDrives()).toContainEqual(
      expect.objectContaining({DeviceID: process.env.SystemDrive, DriveType: 3})
    )
  }
)

it.runIf(
  process.platform === 'win32' &&
    windowsBuild !== undefined &&
    expected === undefined
)(
  'on this Windows machine, with no network drive or disc, gives Codex the Sandbox or else the reason its build gives',
  async () => {
    const withoutMxc =
      windowsInstallation === 'Client'
        ? ['update-windows', 'update-to-windows-11']
        : ['not-on-this-platform']

    expect(
      await probeCodexSandbox(CODEX_PROGRAM, undefined, probeDeps('win32'))
    ).toBeOneOf([
      {available: true},
      ...withoutMxc.map(reason => ({available: false, reason})),
    ])
  }
)

it.runIf(process.platform === 'win32' && expected !== undefined)(
  'on this Windows machine, reads the drive the job mapped as a network drive, and finds what the job set up',
  async () => {
    const deps = probeDeps('win32')

    expect(await deps.windowsDrives()).toContainEqual(
      expect.objectContaining({DriveType: 4})
    )
    // MXC_BUILD, since the drives are read only on a build MXC runs on, which
    // the runner's may not be.
    expect(
      await probeCodexSandbox(CODEX_PROGRAM, undefined, {
        ...deps,
        windowsBuild: async () => MXC_BUILD,
      })
    ).toEqual({available: false, reason: expected})
  }
)
