import type {Context, Target} from './release-context.ts'

import fs from 'node:fs'
import path from 'node:path'

import {stop} from './relay-run.ts'

export function notesFile(version: string) {
  return `release-notes/v${version}.md`
}

export function notesOf(
  {config}: Context,
  target: Target,
  firstRelease: boolean
) {
  if (target.kind === 'shell') {
    return `Installers for shell ${config.generation}. The app itself is in the \`v*\` releases.`
  }

  const {version} = target

  if (firstRelease) {
    return `Unimatrix Zero ${version}. The app updates to it by itself.`
  }

  const file = notesFile(version)
  const full = path.join(config.root, file)
  const exists = fs.existsSync(full)
  const text = exists ? fs.readFileSync(full, 'utf8') : ''

  if (text.trim() === '') {
    stop([
      `${file} is ${exists ? 'blank' : 'missing'}. Write it by hand, or draft it with bun run release:notes ${version}${exists ? ' --force' : ''}. Merge it, then run the release again.`,
    ])
  }

  return text
}
