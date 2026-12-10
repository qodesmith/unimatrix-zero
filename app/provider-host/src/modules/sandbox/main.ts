import os from 'node:os'
import path from 'node:path'

export {probeClaudeSandbox, probeCodexSandbox, probeDeps} from './probe'

export interface UserHome {
  home: string
  platform: NodeJS.Platform
}

export function userHome(platform: NodeJS.Platform): UserHome {
  return {home: os.homedir(), platform}
}

// pip's and pnpm's caches sit in the OS cache folder on macOS and Linux.
function platformCaches(platform: NodeJS.Platform) {
  switch (platform) {
    case 'darwin':
      return {pnpm: ['Library', 'pnpm', 'store'], os: [['Library', 'Caches']]}
    case 'win32':
      return {
        pnpm: ['AppData', 'Local', 'pnpm'],
        os: [
          ['AppData', 'Local', 'npm-cache'],
          ['AppData', 'Local', 'Yarn'],
          ['AppData', 'Local', 'pip', 'Cache'],
        ],
      }
    default:
      return {pnpm: ['.local', 'share', 'pnpm', 'store'], os: [['.cache']]}
  }
}

/**
 * Writable, or `bun add` fails inside the Sandbox before it reaches the network
 * (ADR 0018).
 */
export function packageCaches({home, platform}: UserHome) {
  const {pnpm, os: osCaches} = platformCaches(platform)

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

function platformCredentials(platform: NodeJS.Platform) {
  switch (platform) {
    case 'darwin':
      return [['Library', 'Keychains']]
    case 'win32':
      return [
        ['AppData', 'Roaming', 'GitHub CLI'],
        ['AppData', 'Roaming', 'Microsoft', 'Credentials'],
        ['AppData', 'Local', 'Microsoft', 'Credentials'],
      ]
    default:
      return [['.local', 'share', 'keyrings']]
  }
}

/** The user's credentials, which nothing the AI runs or reads may open. */
export function credentialFolders({home, platform}: UserHome) {
  return [...COMMON_CREDENTIALS, ...platformCredentials(platform)].map(parts =>
    path.join(home, ...parts)
  )
}
