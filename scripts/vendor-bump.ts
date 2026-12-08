/**
 * Prints only the pins it moved, one per line: the weekly bump reads its
 * stdout.
 */
import fs from 'node:fs'
import path from 'node:path'

import {
  ClaudeRelease,
  CodexRelease,
  HOST_PACKAGE,
  MANIFEST,
  SDK,
  SdkRelease,
  bumpedPins,
} from './vendor-pins.ts'

const root = path.resolve(import.meta.dirname, '..')

async function get(url: string, headers: Record<string, string> = {}) {
  const response = await fetch(url, {headers})

  if (!response.ok) throw new Error(`${url} answered ${response.status}.`)

  return response.json()
}

const token = process.env.GITHUB_TOKEN

const githubHeaders: Record<string, string> = token
  ? {authorization: `Bearer ${token}`}
  : {}

const sdk = SdkRelease.parse(
  await get(`https://registry.npmjs.org/${SDK}/latest`)
)

const [claude, codex] = await Promise.all([
  get(
    `https://downloads.claude.ai/claude-code-releases/${sdk.claudeCodeVersion}/manifest.json`
  ).then(release => ClaudeRelease.parse(release)),
  get(
    'https://api.github.com/repos/openai/codex/releases/latest',
    githubHeaders
  ).then(release => CodexRelease.parse(release)),
])

const bumped = bumpedPins(
  {
    manifest: fs.readFileSync(path.join(root, MANIFEST), 'utf8'),
    hostPackage: fs.readFileSync(path.join(root, HOST_PACKAGE), 'utf8'),
  },
  {sdk, claude, codex}
)

fs.writeFileSync(path.join(root, MANIFEST), bumped.manifest)

fs.writeFileSync(path.join(root, HOST_PACKAGE), bumped.hostPackage)

for (const change of bumped.changes) console.log(change)
