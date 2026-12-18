import path from 'node:path'
import {z} from 'zod'

export const MANIFEST = 'app/main/src/modules/vendor-programs/dev-manifest.json'
export const HOST_PACKAGE = 'app/provider-host/package.json'
export const SDK = '@anthropic-ai/claude-agent-sdk'

export const CODEX_PROTOCOL =
  'app/provider-host/src/modules/codex-driver/protocol'

export const INSTALLED_SDK = path.join(
  path.dirname(HOST_PACKAGE),
  'node_modules',
  SDK
)

const Manifest = z.looseObject({
  vendorPrograms: z.record(z.string(), z.looseObject({version: z.string()})),
})

const HostPackage = z.looseObject({
  dependencies: z.looseObject({[SDK]: z.string()}),
})

export function pinsOf(manifest: string, hostPackage: string) {
  const {vendorPrograms} = Manifest.parse(JSON.parse(manifest))
  const {dependencies} = HostPackage.parse(JSON.parse(hostPackage))

  return new Map([
    ...Object.entries(vendorPrograms)
      // CI's own tests run a new `git`, so its bump skips the gate (ADR 0024).
      .filter(([name]) => name !== 'git')
      .map(([name, {version}]) => [name, version] as const),
    [SDK, dependencies[SDK]] as const,
  ])
}

export type Pins = ReturnType<typeof pinsOf>

function pinChanges(base: Pins, head: Pins) {
  const names = new Set([...base.keys(), ...head.keys()])

  return [...names].flatMap(name =>
    base.get(name) === head.get(name)
      ? []
      : [`${name} ${base.get(name) ?? 'none'} → ${head.get(name) ?? 'none'}`]
  )
}

export const SdkRelease = z.looseObject({
  version: z.string(),
  claudeCodeVersion: z.string(),
})

export const ClaudeRelease = z.looseObject({
  version: z.string(),
  platforms: z.record(
    z.string(),
    z.looseObject({binary: z.string(), checksum: z.string(), size: z.number()})
  ),
})

export const SdkPackument = z.looseObject({
  'dist-tags': z.looseObject({latest: z.string()}),
  time: z.record(z.string(), z.string()),
  versions: z.record(z.string(), z.unknown()),
})

export const GitHubRelease = z.looseObject({
  tag_name: z.string(),
  published_at: z.string(),
  prerelease: z.boolean(),
  assets: z.array(
    z.looseObject({
      name: z.string(),
      browser_download_url: z.string(),
      digest: z.string().nullable(),
      size: z.number(),
    })
  ),
})

export interface Releases {
  sdk: z.infer<typeof SdkRelease>
  claude: z.infer<typeof ClaudeRelease>
  codex: GitHubRelease
}

export type GitHubRelease = z.infer<typeof GitHubRelease>

// Zod's output puts the keys a schema names first, so each schema names them
// in the file's order, and the bump rewrites no more of the file than it moves.
const Json = z.record(z.string(), z.unknown())

const Program = z.looseObject({
  version: z.string(),
  builds: z.record(z.string(), z.looseObject({url: z.string()})),
})

const BumpableManifest = z.looseObject({
  vendorPrograms: z.looseObject({
    claude: Program,
    codex: Program,
    git: Program,
  }),
})

const BUMPED = Object.keys(BumpableManifest.shape.vendorPrograms.shape)

const NOT_BUMPED = {
  bubblewrap: '#400',
  socat: '#400',
} satisfies Record<string, string>

const Pinned = z.looseObject({version: z.string(), builds: z.json()})
const Section = z.record(z.string(), z.json())

function programsIn(
  value: z.infer<typeof Section>[string],
  name: string
): string[] {
  if (Pinned.safeParse(value).success) return [name]

  const section = Section.safeParse(value)

  return section.success
    ? Object.entries(section.data).flatMap(([key, child]) =>
        programsIn(child, key)
      )
    : []
}

export function unbumpedPrograms(
  manifest: string,
  notBumped: Record<string, string> = NOT_BUMPED
) {
  const programs = programsIn(z.json().parse(JSON.parse(manifest)), '')

  return [
    ...programs
      .filter(name => !BUMPED.includes(name) && !(name in notBumped))
      .map(
        name =>
          `  ${name} is in the manifest, but the weekly vendor bump doesn’t move it. Add it to a bump in scripts/vendor-pins.ts, and to that bump’s pins filter in vendor-bump.yml, or exempt it in NOT_BUMPED with the ticket that will.`
      ),
    ...BUMPED.filter(name => name in notBumped).map(
      name =>
        `  ${name} is exempt from the weekly vendor bump (${notBumped[name]}), but the bump moves it. Remove it from NOT_BUMPED.`
    ),
  ]
}

function bumpedBuilds(
  program: z.infer<typeof Program>,
  version: string,
  buildFor: (platform: string, url: string) => object
) {
  return {
    ...program,
    version,
    builds: Object.fromEntries(
      Object.entries(program.builds).map(([platform, build]) => [
        platform,
        {...build, ...buildFor(platform, build.url)},
      ])
    ),
  }
}

function claudeBuild(release: Releases['claude']) {
  return (platform: string) => {
    const build = release.platforms[platform]

    if (!build) {
      throw new Error(
        `claude ${release.version} publishes no build for ${platform}.`
      )
    }

    return {
      url: `https://downloads.claude.ai/claude-code-releases/${release.version}/${platform}/${build.binary}`,
      sha256: build.checksum,
      size: build.size,
    }
  }
}

function codexBuild(release: GitHubRelease) {
  return (_platform: string, url: string) => {
    const name = url.split('/').at(-1) ?? ''

    return releaseAsset(release, 'Codex', each => each === name, name)
  }
}

function releaseAsset(
  release: GitHubRelease,
  publisher: string,
  find: (name: string) => boolean,
  wanted: string
) {
  const asset = release.assets.find(each => find(each.name))

  if (!asset) {
    throw new Error(`${publisher} ${release.tag_name} publishes no ${wanted}.`)
  }

  if (!asset.digest?.startsWith('sha256:')) {
    throw new Error(
      `${publisher} ${release.tag_name} publishes no sha256 for ${asset.name}.`
    )
  }

  return {
    url: asset.browser_download_url,
    sha256: asset.digest.slice('sha256:'.length),
    size: asset.size,
  }
}

// An asset's name carries the build's commit (dugite-native-v2.56.1-238326e-
// macOS-arm64.tar.gz), so each build is found by the platform at its end.
function gitBuild(release: GitHubRelease) {
  return (_platform: string, url: string) => {
    const suffix = `-${url.split('-').slice(-2).join('-')}`

    return releaseAsset(
      release,
      'dugite-native',
      name => name.endsWith(suffix),
      `build ending ${suffix}`
    )
  }
}

function isNewer(version: string, than = '') {
  return version.localeCompare(than, 'en', {numeric: true}) > 0
}

function publishedBy(time: string | undefined, settledBy: Date) {
  return Date.parse(time ?? '') <= settledBy.getTime()
}

// GitHub lists releases newest first.
export function settledGitHubRelease(
  repo: string,
  releases: GitHubRelease[],
  settledBy: Date
) {
  const release = releases.find(
    each => !each.prerelease && publishedBy(each.published_at, settledBy)
  )

  if (!release) {
    throw new Error(
      `${repo} has no full release published by ${settledBy.toISOString()} among its newest ${releases.length}.`
    )
  }

  return release
}

// npm's latest tag can move back off a bad release, so nothing above it is
// picked.
export function settledSdkRelease(
  packument: z.infer<typeof SdkPackument>,
  settledBy: Date
) {
  const {latest} = packument['dist-tags']

  const version = Object.keys(packument.versions)
    .filter(
      each =>
        !each.includes('-') &&
        !isNewer(each, latest) &&
        publishedBy(packument.time[each], settledBy)
    )
    .reduce((newest, each) => (isNewer(each, newest) ? each : newest), '')

  if (!version) {
    throw new Error(
      `${SDK} has no release up to ${latest} published by ${settledBy.toISOString()}.`
    )
  }

  return SdkRelease.parse(packument.versions[version])
}

export function bumpedPins(
  files: {manifest: string; hostPackage: string},
  settled: Releases
) {
  if (settled.claude.version !== settled.sdk.claudeCodeVersion) {
    throw new Error(
      `Agent SDK ${settled.sdk.version} drives claude ${settled.sdk.claudeCodeVersion}, not claude ${settled.claude.version}.`
    )
  }

  const pinned = pinsOf(files.manifest, files.hostPackage)
  const manifest = BumpableManifest.parse(JSON.parse(files.manifest))
  const {vendorPrograms} = manifest
  const hostPackage = Json.parse(JSON.parse(files.hostPackage))
  const dependencies = Json.parse(hostPackage.dependencies)

  // The SDK drives one claude build, so the two move together.
  const moveSdk = isNewer(settled.sdk.version, pinned.get(SDK))
  const codexVersion = settled.codex.tag_name.replace(/^rust-v/, '')
  const moveCodex = isNewer(codexVersion, pinned.get('codex'))

  const bumpedManifest = {
    ...manifest,
    vendorPrograms: {
      ...vendorPrograms,
      claude: moveSdk
        ? bumpedBuilds(
            vendorPrograms.claude,
            settled.claude.version,
            claudeBuild(settled.claude)
          )
        : vendorPrograms.claude,
      codex: moveCodex
        ? bumpedBuilds(
            vendorPrograms.codex,
            codexVersion,
            codexBuild(settled.codex)
          )
        : vendorPrograms.codex,
    },
  }

  const bumpedHostPackage = {
    ...hostPackage,
    dependencies: {
      ...dependencies,
      [SDK]: moveSdk ? settled.sdk.version : dependencies[SDK],
    },
  }

  const bumped = {
    manifest: `${JSON.stringify(bumpedManifest, null, 2)}\n`,
    hostPackage: `${JSON.stringify(bumpedHostPackage, null, 2)}\n`,
  }

  return {
    ...bumped,
    changes: pinChanges(pinned, pinsOf(bumped.manifest, bumped.hostPackage)),
  }
}

// Rebuilds of one git keep their own version (2.56.0-2), so each unpacks into
// its own folder.
export function bumpedGit(manifest: string, settled: GitHubRelease) {
  const parsed = BumpableManifest.parse(JSON.parse(manifest))
  const {git} = parsed.vendorPrograms
  const version = settled.tag_name.replace(/^v/, '')

  if (!isNewer(version, git.version)) return {manifest, changes: []}

  const bumped = {
    ...parsed,
    vendorPrograms: {
      ...parsed.vendorPrograms,
      git: bumpedBuilds(git, version, gitBuild(settled)),
    },
  }

  return {
    manifest: `${JSON.stringify(bumped, null, 2)}\n`,
    changes: [`git ${git.version} → ${version}`],
  }
}

export type GitHubApi = (path: string) => Promise<string>

const Compare = z.looseObject({
  merge_base_commit: z.looseObject({sha: z.string()}),
})

const Contents = z.looseObject({content: z.string()})

async function pinsAt(api: GitHubApi, repo: string, sha: string) {
  const [manifest, hostPackage] = await Promise.all(
    [MANIFEST, HOST_PACKAGE].map(async file => {
      const {content} = Contents.parse(
        JSON.parse(await api(`repos/${repo}/contents/${file}?ref=${sha}`))
      )

      return Buffer.from(content, 'base64').toString('utf8')
    })
  )

  return pinsOf(manifest ?? '', hostPackage ?? '')
}

export async function bumpOf(
  api: GitHubApi,
  repo: string,
  pr: {base: string; head: string}
) {
  const compared = Compare.parse(
    JSON.parse(await api(`repos/${repo}/compare/${pr.base}...${pr.head}`))
  )

  const [base, head] = await Promise.all([
    pinsAt(api, repo, compared.merge_base_commit.sha),
    pinsAt(api, repo, pr.head),
  ])

  return pinChanges(base, head)
}
