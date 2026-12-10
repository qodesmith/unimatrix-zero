import os from 'node:os'
import path from 'node:path'

export {
  createProbeFeed,
  probeClaudeSandbox,
  probeCodexSandbox,
  probeDeps,
} from './probe'

export interface UserHome {
  home: string
  platform: NodeJS.Platform
}

export function userHome(platform: NodeJS.Platform): UserHome {
  return {home: os.homedir(), platform}
}

/** Linux's, which other Unix-like platforms share. */
const UNIX_CACHES = {
  pnpm: ['.local', 'share', 'pnpm', 'store'],
  os: [['.cache']],
}

// pip's and pnpm's caches sit in the OS cache folder on macOS and Linux.
const PLATFORM_CACHES: Partial<Record<NodeJS.Platform, typeof UNIX_CACHES>> = {
  darwin: {pnpm: ['Library', 'pnpm', 'store'], os: [['Library', 'Caches']]},
  win32: {
    pnpm: ['AppData', 'Local', 'pnpm'],
    os: [
      ['AppData', 'Local', 'npm-cache'],
      ['AppData', 'Local', 'Yarn'],
      ['AppData', 'Local', 'pip', 'Cache'],
    ],
  },
}

/**
 * Writable, or `bun add` fails inside the Sandbox before it reaches the network
 * (ADR 0018).
 */
export function packageCaches({home, platform}: UserHome) {
  const {pnpm, os: osCaches} = PLATFORM_CACHES[platform] ?? UNIX_CACHES

  return [
    ['.bun', 'install', 'cache'],
    ['.npm'],
    pnpm,
    ['.yarn', 'berry'],
    ['.cargo', 'registry'],
    ['.cargo', 'git'],
    ...osCaches,
  ].map(parts => path.join(home, ...parts))
}

const COMMON_CREDENTIALS = [
  ['.ssh'],
  ['.aws'],
  ['.config', 'gh'],
  ['.kube'],
  ['.gnupg'],
]

/** Linux's, which other Unix-like platforms share. */
const UNIX_CREDENTIALS = [['.local', 'share', 'keyrings']]

const PLATFORM_CREDENTIALS: Partial<
  Record<NodeJS.Platform, typeof UNIX_CREDENTIALS>
> = {
  darwin: [['Library', 'Keychains']],
  win32: [
    ['AppData', 'Roaming', 'GitHub CLI'],
    ['AppData', 'Roaming', 'Microsoft', 'Credentials'],
    ['AppData', 'Local', 'Microsoft', 'Credentials'],
  ],
}

/** The user's credentials, which nothing the AI runs or reads may open. */
export function credentialFolders({home, platform}: UserHome) {
  return [
    ...COMMON_CREDENTIALS,
    ...(PLATFORM_CREDENTIALS[platform] ?? UNIX_CREDENTIALS),
  ].map(parts => path.join(home, ...parts))
}
