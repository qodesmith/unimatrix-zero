import type {Cloner} from './clone'
import type {Git} from './git'
import type {VersionedFolder} from './store'

import {randomUUID} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import {clonerFor, createCappedCopier} from './clone'
import {ownRepositories} from './store'

/** Rebuilt by macOS in every folder it shows. */
const NEVER_BROUGHT = new Set(['.DS_Store'])

function entriesOf(output: string) {
  return output
    .split('\0')
    .filter(entry => entry !== '')
    .map(entry => entry.replace(/\/$/, ''))
}

/**
 * The files a Snapshot leaves out, relative to `folder`: ignored files, and
 * each repository's own `.git`. An empty index lists every file as untracked.
 */
async function leftOut(
  git: Git,
  {store, folder, index}: VersionedFolder
): Promise<string[]> {
  const checkout = {folder, index}

  const [ignored, repositories] = await Promise.all([
    git({store, checkout}, [
      'ls-files',
      '-z',
      '--others',
      '--ignored',
      '--exclude-standard',
      '--directory',
    ]),
    ownRepositories(git, store, checkout).then(entries =>
      entries.map(entry => entry.slice(0, -1))
    ),
  ])

  const inside = await Promise.all(
    repositories.map(async repository => {
      const nested = await leftOut(git, {
        store,
        folder: path.join(folder, repository),
        index: `${index}.${randomUUID()}`,
      })

      return [`${repository}/.git`].concat(
        nested.map(entry => path.posix.join(repository, entry))
      )
    })
  )

  return [...entriesOf(ignored), ...inside.flat()].filter(
    entry => !NEVER_BROUGHT.has(path.posix.basename(entry))
  )
}

async function bring(
  entry: string,
  {from, to}: {from: string; to: string},
  ways: Cloner[]
) {
  const source = path.join(from, ...entry.split('/'))
  const target = path.join(to, ...entry.split('/'))

  if (!fs.existsSync(source)) return true

  fs.mkdirSync(path.dirname(target), {recursive: true})

  for (const way of ways) {
    try {
      if (await way(source, target)) return true
    } catch {
      fs.rmSync(target, {recursive: true, force: true})
    }
  }

  return false
}

export async function leftOutOf(git: Git, versioned: VersionedFolder) {
  fs.mkdirSync(path.dirname(versioned.index), {recursive: true})

  return leftOut(git, versioned)
}

/**
 * Brings the files a Snapshot leaves out from the Working copy `source` into
 * the new one `to`, and returns the ones it left behind.
 */
export async function bringLeftOut(
  git: Git,
  source: VersionedFolder,
  {to, platform}: {to: string; platform: NodeJS.Platform}
): Promise<string[]> {
  const from = source.folder
  const entries = await leftOutOf(git, source)

  if (entries.length === 0) return []

  const cloner = await clonerFor(platform, from, to).catch(() => null)
  const ways = [...(cloner ? [cloner] : []), createCappedCopier()]
  const missing: string[] = []

  for (const entry of entries) {
    if (!(await bring(entry, {from, to}, ways))) missing.push(entry)
  }

  return missing
}
