/**
 * `bun run vendor-bump providers` moves the Agent SDK, `claude` and Codex;
 * `bun run vendor-bump git` moves the app's own `git`, which gets its own PR.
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
  SdkRelease,
  bumpedGit,
  bumpedPins,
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

async function latestRelease(repo: string) {
  return GitHubRelease.parse(
    await get(
      `https://api.github.com/repos/${repo}/releases/latest`,
      githubHeaders
    )
  )
}

const manifest = fs.readFileSync(path.join(root, MANIFEST), 'utf8')

async function bumpedProviders() {
  const sdk = SdkRelease.parse(
    await get(`https://registry.npmjs.org/${SDK}/latest`)
  )

  const [claude, codex] = await Promise.all([
    get(
      `https://downloads.claude.ai/claude-code-releases/${sdk.claudeCodeVersion}/manifest.json`
    ).then(release => ClaudeRelease.parse(release)),
    latestRelease('openai/codex'),
  ])

  const bumped = bumpedPins(
    {
      manifest,
      hostPackage: fs.readFileSync(path.join(root, HOST_PACKAGE), 'utf8'),
    },
    {sdk, claude, codex}
  )

  fs.writeFileSync(path.join(root, HOST_PACKAGE), bumped.hostPackage)

  return bumped
}

const bumped =
  target.data === 'git'
    ? bumpedGit(manifest, await latestRelease('desktop/dugite-native'))
    : await bumpedProviders()

fs.writeFileSync(path.join(root, MANIFEST), bumped.manifest)

for (const change of bumped.changes) console.log(change)
