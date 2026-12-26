import type {SignInRequest} from '@uz/contract/host'

import {execFile} from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'

export const STRIPPED_PREFIXES = ['ANTHROPIC_', 'CLAUDE_', 'OPENAI_', 'CODEX_']

export function vendorEnvironment(base: NodeJS.ProcessEnv) {
  const kept = Object.entries(base).filter(
    (entry): entry is [string, string] =>
      entry[1] !== undefined &&
      !STRIPPED_PREFIXES.some(prefix =>
        entry[0].toUpperCase().startsWith(prefix)
      )
  )

  return Object.fromEntries(kept)
}

// Unlike the `/usr/bin` stubs, opens no dialog. Passes for any `DEVELOPER_DIR`,
// so it runs without one.
export async function macHasDeveloperTools(
  base: NodeJS.ProcessEnv,
  xcodeSelect = '/usr/bin/xcode-select'
) {
  const {DEVELOPER_DIR: _named, ...env} = base

  return new Promise<boolean>(resolve => {
    execFile(
      xcodeSelect,
      ['-p'],
      {env, timeout: 10_000, windowsHide: true},
      error => {
        // Only an exit has a numeric code. A hang or failed start counts as
        // having the tools (ADR 0025).
        resolve(!Number.isInteger(error?.code))
      }
    )
  })
}

async function isExecutable(file: string) {
  try {
    await fs.access(file, fs.constants.X_OK)

    return true
  } catch {
    return false
  }
}

async function isDeveloperFolder(folder: string | undefined) {
  if (!folder) return false

  const found = await Promise.all(
    [folder, path.join(folder, 'Contents', 'Developer')].map(async root =>
      isExecutable(path.join(root, 'usr', 'bin', 'xcrun'))
    )
  )

  return found.includes(true)
}

export async function withDeveloperDir(
  base: NodeJS.ProcessEnv,
  developerDir: string | undefined,
  hasDeveloperTools: typeof macHasDeveloperTools
) {
  if (!developerDir || (await hasDeveloperTools(base))) return base

  if (await isDeveloperFolder(base.DEVELOPER_DIR)) return base

  return {...base, DEVELOPER_DIR: developerDir}
}

function withFolderOnPath(
  base: NodeJS.ProcessEnv,
  folder: string | undefined,
  place: 'first' | 'last'
) {
  if (!folder) return base

  // A copy of a Windows environment holds it as `Path`.
  const name =
    Object.keys(base).find(key => key.toUpperCase() === 'PATH') ?? 'PATH'

  const own = base[name]

  if (!own) return {...base, [name]: folder}

  return {
    ...base,
    [name]:
      place === 'first'
        ? `${folder}${path.delimiter}${own}`
        : `${own}${path.delimiter}${folder}`,
  }
}

/** Last, so the user's own program of the same name wins (ADR 0026). */
export function withFolderLast(
  base: NodeJS.ProcessEnv,
  folder: string | undefined
) {
  return withFolderOnPath(base, folder, 'last')
}

/**
 * First, so `claude` runs the app's bubblewrap and socat rather than none or
 * the user's own (ADR 0018).
 */
export function withFolderFirst(
  base: NodeJS.ProcessEnv,
  folder: string | undefined
) {
  return withFolderOnPath(base, folder, 'first')
}

export async function withAppFolders(
  base: NodeJS.ProcessEnv,
  {
    developerDir,
    gitFolder,
    adminFolder,
  }: Pick<SignInRequest, 'developerDir' | 'gitFolder' | 'adminFolder'>,
  hasDeveloperTools: typeof macHasDeveloperTools
) {
  const withGit = withFolderLast(
    await withDeveloperDir(base, developerDir, hasDeveloperTools),
    gitFolder
  )

  return withFolderLast(withGit, adminFolder)
}
