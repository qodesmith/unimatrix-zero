/**
 * Prints only the pins it moved, one per line: the weekly bump reads its
 * stdout.
 */
import fs from 'node:fs'
import path from 'node:path'
import {z} from 'zod'

import {
  ClaudeRelease,
  GitHubRelease,
  HOST_PACKAGE,
  MANIFEST,
  SDK,
  SdkPackument,
  bumpedGit,
  bumpedPins,
  settledGitHubRelease,
  settledSdkRelease,
} from './vendor-pins.ts'

const root = path.resolve(import.meta.dirname, '..')
const target = z.enum(['providers', 'git']).safeParse(process.argv[2])

if (!target.success) {
  throw new Error(
    'Name the pins to move: bun run vendor-bump providers, or bun run vendor-bump git.'
  )
}

async function get(url: string, headers: Record<string, string> = {}) {
  const response = await fetch(url, {headers})

  if (!response.ok) throw new Error(`${url} answered ${response.status}.`)

  return response.json()
}

const token = process.env.GITHUB_TOKEN

const githubHeaders: Record<string, string> = token
  ? {authorization: `Bearer ${token}`}
  : {}

const Bunfig = z.looseObject({
  install: z.looseObject({minimumReleaseAge: z.number()}),
})

const {install} = Bunfig.parse(
  Bun.TOML.parse(await Bun.file(path.join(root, 'bunfig.toml')).text())
)

const settledBy = new Date(Date.now() - install.minimumReleaseAge * 1000)

async function settledRelease(publisher: string, repo: string) {
  const releases = z
    .array(GitHubRelease)
    .parse(
      await get(
        `https://api.github.com/repos/${repo}/releases?per_page=100`,
        githubHeaders
      )
    )

  return settledGitHubRelease(publisher, releases, settledBy)
}

const manifest = fs.readFileSync(path.join(root, MANIFEST), 'utf8')

async function bumpedProviders() {
  const sdk = settledSdkRelease(
    SdkPackument.parse(await get(`https://registry.npmjs.org/${SDK}`)),
    settledBy
  )

  const [claude, codex] = await Promise.all([
    get(
      `https://downloads.claude.ai/claude-code-releases/${sdk.claudeCodeVersion}/manifest.json`
    ).then(release => ClaudeRelease.parse(release)),
    settledRelease('Codex', 'openai/codex'),
  ])

  return bumpedPins(
    {
      manifest,
      hostPackage: fs.readFileSync(path.join(root, HOST_PACKAGE), 'utf8'),
    },
    {sdk, claude, codex}
  )
}

const bumped: {manifest: string; hostPackage?: string; changes: string[]} =
  target.data === 'git'
    ? bumpedGit(
        manifest,
        await settledRelease('dugite-native', 'desktop/dugite-native')
      )
    : await bumpedProviders()

fs.writeFileSync(path.join(root, MANIFEST), bumped.manifest)

if (bumped.hostPackage !== undefined) {
  fs.writeFileSync(path.join(root, HOST_PACKAGE), bumped.hostPackage)
}

for (const change of bumped.changes) console.log(change)
