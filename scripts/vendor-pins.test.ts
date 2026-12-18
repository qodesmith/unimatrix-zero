import type {Releases} from './vendor-pins.ts'

import {describe, expect, it} from 'vitest'

import {
  HOST_PACKAGE,
  MANIFEST,
  bumpOf,
  bumpedGit,
  bumpedPins,
  settledGitHubRelease,
  settledSdkRelease,
  unbumpedPrograms,
} from './vendor-pins.ts'

interface PinVersions {
  claude: string
  codex: string
  sdk: string
  git?: string
  other?: string
}

function files(pins: PinVersions) {
  const manifest = {
    vendorPrograms: {
      claude: {version: pins.claude, builds: {}},
      codex: {version: pins.codex, builds: {}},
      git: {version: pins.git ?? '2.56.1', builds: {}},
    },
  }

  const hostPackage = {
    dependencies: {
      '@anthropic-ai/claude-agent-sdk': pins.sdk,
      zod: pins.other ?? '^4.0.0',
    },
  }

  return new Map([
    [MANIFEST, JSON.stringify(manifest)],
    [HOST_PACKAGE, JSON.stringify(hostPackage)],
  ])
}

const PINNED: PinVersions = {
  claude: '2.1.307',
  codex: '0.163.0',
  sdk: '0.3.307',
}

function apiAt(head: PinVersions) {
  const refs = new Map([
    ['fork-point', PINNED],
    ['head', head],
  ])

  return async (call: string) => {
    if (call === 'repos/o/r/compare/main-tip...head') {
      return JSON.stringify({merge_base_commit: {sha: 'fork-point'}})
    }

    const [, file = '', ref = ''] =
      /^repos\/o\/r\/contents\/(.+)\?ref=(.+)$/.exec(call) ?? []

    const pins = refs.get(ref)
    const content = pins && files(pins).get(file)

    if (content === undefined) throw new Error(`Unexpected call: ${call}`)

    return JSON.stringify({content: Buffer.from(content).toString('base64')})
  }
}

const pr = {base: 'main-tip', head: 'head'}

describe('a bump PR', () => {
  it('is one that moves a vendor program’s version from where it branched', async () => {
    const head = {...PINNED, claude: '2.1.322', codex: '0.170.0'}

    await expect(bumpOf(apiAt(head), 'o/r', pr)).resolves.toEqual([
      'claude 2.1.307 → 2.1.322',
      'codex 0.163.0 → 0.170.0',
    ])
  })

  it('is one that moves the Agent SDK', async () => {
    const head = {...PINNED, sdk: '0.3.322', other: '^4.1.0'}

    await expect(bumpOf(apiAt(head), 'o/r', pr)).resolves.toEqual([
      '@anthropic-ai/claude-agent-sdk 0.3.307 → 0.3.322',
    ])
  })

  it('isn’t one that moves only the app’s own git', async () => {
    const head = {...PINNED, git: '2.57.0'}

    await expect(bumpOf(apiAt(head), 'o/r', pr)).resolves.toEqual([])
  })
})

const PINNED_FILES = {
  manifest: JSON.stringify({
    vendorPrograms: {
      claude: {
        version: '2.1.307',
        builds: {
          'darwin-arm64': {
            url: 'https://downloads.claude.ai/claude-code-releases/2.1.307/darwin-arm64/claude',
            sha256: 'old-claude-mac',
            size: 1,
          },
          'win32-x64': {
            url: 'https://downloads.claude.ai/claude-code-releases/2.1.307/win32-x64/claude.exe',
            sha256: 'old-claude-windows',
            size: 2,
          },
        },
      },
      codex: {
        version: '0.163.0',
        builds: {
          'darwin-arm64': {
            url: 'https://github.com/openai/codex/releases/download/rust-v0.163.0/codex-app-server-package-aarch64-apple-darwin.tar.gz',
            sha256: 'old-codex-mac',
            size: 3,
            archive: {format: 'tar.gz', entrypoint: 'bin/codex-app-server'},
          },
        },
      },
      git: {version: '2.56.1', builds: {}},
    },
  }),
  hostPackage: JSON.stringify({
    name: '@uz/provider-host',
    dependencies: {'@anthropic-ai/claude-agent-sdk': '0.3.307', zod: '^4.0.0'},
  }),
}

const MAC_CODEX = {
  name: 'codex-app-server-package-aarch64-apple-darwin.tar.gz',
  browser_download_url:
    'https://github.com/openai/codex/releases/download/rust-v0.174.0/codex-app-server-package-aarch64-apple-darwin.tar.gz',
  digest: 'sha256:new-codex-mac',
  size: 30,
}

const INTEL_MAC_CODEX = {
  name: 'codex-app-server-package-x86_64-apple-darwin.tar.gz',
  browser_download_url:
    'https://github.com/openai/codex/releases/download/rust-v0.174.0/codex-app-server-package-x86_64-apple-darwin.tar.gz',
  digest: 'sha256:unused',
  size: 99,
}

const LATEST: Releases = {
  sdk: {version: '0.3.337', claudeCodeVersion: '2.1.337'},
  claude: {
    version: '2.1.337',
    platforms: {
      'darwin-arm64': {binary: 'claude', checksum: 'new-claude-mac', size: 10},
      'win32-x64': {
        binary: 'claude.exe',
        checksum: 'new-claude-windows',
        size: 20,
      },
      'linux-x64-musl': {binary: 'claude', checksum: 'unused', size: 99},
    },
  },
  codex: {
    tag_name: 'rust-v0.174.0',
    published_at: '2026-12-01T00:00:00Z',
    prerelease: false,
    assets: [MAC_CODEX, INTEL_MAC_CODEX],
  },
}

describe('a weekly bump', () => {
  it('moves the SDK, the claude build it names and Codex, each build hashed as its vendor publishes it', () => {
    const bumped = bumpedPins(PINNED_FILES, LATEST)

    expect(JSON.parse(bumped.manifest)).toEqual({
      vendorPrograms: {
        claude: {
          version: '2.1.337',
          builds: {
            'darwin-arm64': {
              url: 'https://downloads.claude.ai/claude-code-releases/2.1.337/darwin-arm64/claude',
              sha256: 'new-claude-mac',
              size: 10,
            },
            'win32-x64': {
              url: 'https://downloads.claude.ai/claude-code-releases/2.1.337/win32-x64/claude.exe',
              sha256: 'new-claude-windows',
              size: 20,
            },
          },
        },
        codex: {
          version: '0.174.0',
          builds: {
            'darwin-arm64': {
              url: 'https://github.com/openai/codex/releases/download/rust-v0.174.0/codex-app-server-package-aarch64-apple-darwin.tar.gz',
              sha256: 'new-codex-mac',
              size: 30,
              archive: {format: 'tar.gz', entrypoint: 'bin/codex-app-server'},
            },
          },
        },
        git: {version: '2.56.1', builds: {}},
      },
    })

    expect(JSON.parse(bumped.hostPackage)).toEqual({
      name: '@uz/provider-host',
      dependencies: {
        '@anthropic-ai/claude-agent-sdk': '0.3.337',
        zod: '^4.0.0',
      },
    })

    expect(bumped.changes).toEqual([
      'claude 2.1.307 → 2.1.337',
      'codex 0.163.0 → 0.174.0',
      '@anthropic-ai/claude-agent-sdk 0.3.307 → 0.3.337',
    ])
  })

  it('leaves a pin newer than the vendor’s latest release where it is', () => {
    const ahead = {
      manifest: PINNED_FILES.manifest
        .replaceAll('2.1.307', '2.1.340')
        .replaceAll('0.163.0', '0.180.0'),
      hostPackage: PINNED_FILES.hostPackage.replace('0.3.307', '0.3.340'),
    }

    const bumped = bumpedPins(ahead, LATEST)

    expect(bumped.changes).toEqual([])
    expect(JSON.parse(bumped.manifest)).toEqual(JSON.parse(ahead.manifest))
  })

  it('refuses a claude release other than the one the SDK drives, naming both', () => {
    const latest = {...LATEST, claude: {...LATEST.claude, version: '2.1.338'}}

    expect(() => bumpedPins(PINNED_FILES, latest)).toThrow(
      'Agent SDK 0.3.337 drives claude 2.1.337, not claude 2.1.338.'
    )
  })

  it.each([
    {
      missing: 'a claude build',
      latest: {
        ...LATEST,
        claude: {
          ...LATEST.claude,
          platforms: Object.fromEntries(
            Object.entries(LATEST.claude.platforms).filter(
              ([platform]) => platform !== 'win32-x64'
            )
          ),
        },
      },
      error: 'claude 2.1.337 publishes no build for win32-x64.',
    },
    {
      missing: 'a Codex build',
      latest: {...LATEST, codex: {...LATEST.codex, assets: [INTEL_MAC_CODEX]}},
      error:
        'Codex rust-v0.174.0 publishes no codex-app-server-package-aarch64-apple-darwin.tar.gz.',
    },
    {
      missing: 'a Codex build’s hash',
      latest: {
        ...LATEST,
        codex: {
          ...LATEST.codex,
          assets: [{...MAC_CODEX, digest: null}, INTEL_MAC_CODEX],
        },
      },
      error:
        'Codex rust-v0.174.0 publishes no sha256 for codex-app-server-package-aarch64-apple-darwin.tar.gz.',
    },
  ])('refuses a release missing $missing, naming it', ({latest, error}) => {
    expect(() => bumpedPins(PINNED_FILES, latest)).toThrow(error)
  })
})

function dugite(name: string, tag = 'v2.57.0-1') {
  return `https://github.com/desktop/dugite-native/releases/download/${tag}/${name}`
}

const PINNED_GIT = JSON.stringify({
  vendorPrograms: {
    claude: {version: '2.1.307', builds: {}},
    codex: {version: '0.163.0', builds: {}},
    git: {
      version: '2.56.1',
      builds: {
        'darwin-arm64': {
          url: dugite(
            'dugite-native-v2.56.1-238326e-macOS-arm64.tar.gz',
            'v2.56.1'
          ),
          sha256: 'old-git-mac',
          size: 1,
          archive: {format: 'tar.gz', entrypoint: 'bin/git'},
        },
        'win32-arm64': {
          url: dugite(
            'dugite-native-v2.56.1-238326e-windows-arm64.tar.gz',
            'v2.56.1'
          ),
          sha256: 'old-git-windows',
          size: 2,
          archive: {format: 'tar.gz', entrypoint: 'cmd/git.exe'},
        },
      },
    },
  },
})

function gitAsset(suffix: string, digest: string, size: number) {
  const name = `dugite-native-v2.57.0-a1b2c3d-${suffix}`

  return {name, browser_download_url: dugite(name), digest, size}
}

const MAC_GIT = gitAsset('macOS-arm64.tar.gz', 'sha256:new-git-mac', 10)

const WINDOWS_GIT = gitAsset(
  'windows-arm64.tar.gz',
  'sha256:new-git-windows',
  20
)

const LATEST_GIT = {
  tag_name: 'v2.57.0-1',
  published_at: '2026-12-01T00:00:00Z',
  prerelease: false,
  assets: [
    gitAsset('macOS-x64.tar.gz', 'sha256:unused', 99),
    gitAsset('macOS-arm64.tar.gz.sha256', 'sha256:unused', 99),
    gitAsset('macOS-arm64.lzma', 'sha256:unused', 99),
    MAC_GIT,
    gitAsset('windows-x64.tar.gz', 'sha256:unused', 99),
    WINDOWS_GIT,
  ],
}

describe('a weekly git bump', () => {
  it('moves git alone to the latest release, each build matched by its platform’s suffix and hashed as published', () => {
    const bumped = bumpedGit(PINNED_GIT, LATEST_GIT)

    expect(JSON.parse(bumped.manifest)).toEqual({
      vendorPrograms: {
        claude: {version: '2.1.307', builds: {}},
        codex: {version: '0.163.0', builds: {}},
        git: {
          version: '2.57.0-1',
          builds: {
            'darwin-arm64': {
              url: dugite('dugite-native-v2.57.0-a1b2c3d-macOS-arm64.tar.gz'),
              sha256: 'new-git-mac',
              size: 10,
              archive: {format: 'tar.gz', entrypoint: 'bin/git'},
            },
            'win32-arm64': {
              url: dugite('dugite-native-v2.57.0-a1b2c3d-windows-arm64.tar.gz'),
              sha256: 'new-git-windows',
              size: 20,
              archive: {format: 'tar.gz', entrypoint: 'cmd/git.exe'},
            },
          },
        },
      },
    })

    expect(bumped.changes).toEqual(['git 2.56.1 → 2.57.0-1'])
  })

  it('moves git to a rebuild of the pinned release', () => {
    const bumped = bumpedGit(PINNED_GIT, {...LATEST_GIT, tag_name: 'v2.56.1-1'})

    expect(JSON.parse(bumped.manifest).vendorPrograms.git.version).toBe(
      '2.56.1-1'
    )
    expect(bumped.changes).toEqual(['git 2.56.1 → 2.56.1-1'])
  })

  it.each([
    {latest: 'the pinned release', tag: 'v2.56.1'},
    {latest: 'an older git', tag: 'v2.56.0-2'},
  ])(
    'leaves the pin where it is when the latest release is $latest',
    ({tag}) => {
      expect(bumpedGit(PINNED_GIT, {...LATEST_GIT, tag_name: tag})).toEqual({
        manifest: PINNED_GIT,
        changes: [],
      })
    }
  )

  it('refuses a release missing a platform’s build, naming it', () => {
    const assets = LATEST_GIT.assets.filter(asset => asset !== WINDOWS_GIT)

    expect(() => bumpedGit(PINNED_GIT, {...LATEST_GIT, assets})).toThrow(
      'dugite-native v2.57.0-1 publishes no build ending -windows-arm64.tar.gz.'
    )
  })
})

const SETTLED_BY = new Date('2026-12-14T12:00:00Z')

function githubRelease(tag: string, publishedAt: string, prerelease = false) {
  return {tag_name: tag, published_at: publishedAt, prerelease, assets: []}
}

function sdkPackument(latest: string, published: Record<string, string>) {
  return {
    'dist-tags': {latest},
    time: {created: '2025-01-01T00:00:00Z', ...published},
    versions: Object.fromEntries(
      Object.keys(published).map(version => [
        version,
        {version, claudeCodeVersion: version.replace(/^0\.\d+/, '2.1')},
      ])
    ),
  }
}

describe('the release a weekly bump moves to', () => {
  it('is the newest GitHub release published by the cutoff, skipping a newer one and a prerelease', () => {
    const releases = [
      githubRelease('rust-v0.180.0', '2026-12-14T12:00:01Z'),
      githubRelease('rust-v0.180.0-alpha.1', '2026-12-14T12:00:00Z', true),
      githubRelease('rust-v0.179.0', '2026-12-14T12:00:00Z'),
      githubRelease('rust-v0.178.0', '2026-12-10T00:00:00Z'),
    ]

    expect(
      settledGitHubRelease('openai/codex', releases, SETTLED_BY).tag_name
    ).toBe('rust-v0.179.0')
  })

  it('is the highest Agent SDK version published by the cutoff, up to npm’s latest tag, skipping a prerelease', () => {
    const packument = sdkPackument('0.3.340', {
      '0.3.338': '2026-12-13T00:00:00Z',
      '0.3.339': '2026-12-14T12:00:00Z',
      '0.3.339-beta.1': '2026-12-01T00:00:00Z',
      '0.3.341': '2026-12-01T00:00:00Z',
      '0.3.340': '2026-12-14T12:00:01Z',
      '0.2.99': '2026-12-14T00:00:00Z',
    })

    expect(settledSdkRelease(packument, SETTLED_BY)).toEqual({
      version: '0.3.339',
      claudeCodeVersion: '2.1.339',
    })
  })
})

describe('a program in the manifest', () => {
  const program = {version: '1.0.0', builds: {}}

  it('that the weekly bump neither moves nor exempts fails lint, wherever it sits', () => {
    const manifest = JSON.stringify({
      vendorPrograms: {
        claude: program,
        codex: program,
        git: program,
        bubblewrap: program,
      },
      linuxHelpers: {socat: program},
    })

    expect(unbumpedPrograms(manifest, {})).toEqual([
      '  bubblewrap is in the manifest, but the weekly vendor bump doesn’t move it. Add it to a bump in scripts/vendor-pins.ts, and to that bump’s pins filter in vendor-bump.yml, or exempt it in NOT_BUMPED with the ticket that will.',
      '  socat is in the manifest, but the weekly vendor bump doesn’t move it. Add it to a bump in scripts/vendor-pins.ts, and to that bump’s pins filter in vendor-bump.yml, or exempt it in NOT_BUMPED with the ticket that will.',
    ])
  })

  it('that the weekly bump both moves and exempts fails lint', () => {
    const manifest = JSON.stringify({
      vendorPrograms: {claude: program, codex: program},
    })

    expect(unbumpedPrograms(manifest, {claude: '#1'})).toEqual([
      '  claude is exempt from the weekly vendor bump (#1), but the bump moves it. Remove it from NOT_BUMPED.',
    ])
  })
})
