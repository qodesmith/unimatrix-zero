import path from 'node:path'

/**
 * Where the vendor's Sandbox runs; elsewhere the cards still come first (ADR
 * 0018).
 */
export function hasSandbox(platform: NodeJS.Platform) {
  return platform === 'darwin'
}

/**
 * Writable, or `bun add` fails inside the Sandbox before it reaches the network
 * (ADR 0018).
 */
export function packageCaches(home: string) {
  return [
    ['.bun', 'install', 'cache'],
    ['.npm'],
    ['Library', 'pnpm', 'store'],
    ['.yarn', 'berry'],
    ['.cargo', 'registry'],
    ['.cargo', 'git'],
    ['Library', 'Caches'],
  ].map(parts => path.join(home, ...parts))
}

/** The user's credentials, which nothing the AI runs or reads may open. */
export function credentialFolders(home: string) {
  return [
    ['.ssh'],
    ['.aws'],
    ['.config', 'gh'],
    ['.kube'],
    ['.gnupg'],
    ['Library', 'Keychains'],
  ].map(parts => path.join(home, ...parts))
}
