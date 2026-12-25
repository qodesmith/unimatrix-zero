import type {ArchivedTree} from './format'

import {FilesLeftAside, isLocked} from '#modules/tree-files/main'

export class ReplyRunning extends Error {
  constructor() {
    super('Wait for the Reply to finish, then restore.')
  }
}

export interface RestoreFailure {
  tree: Pick<ArchivedTree, 'id' | 'title'>
  error: Error
}

function named(failures: RestoreFailure[]) {
  const names = failures.map(({tree}) => `“${tree.title ?? 'Untitled Tree'}”`)

  return new Intl.ListFormat('en-US').format(names)
}

function inUse(failures: RestoreFailure[]) {
  const left = failures.length === 1 ? 'it wasn’t' : 'they weren’t'

  return `Another program is using the files of ${named(failures)}, so ${left} fully restored. Nothing was lost. Close any program that may have them open, or wait a minute, then click Restore again.`
}

function leftAside(failures: RestoreFailure[]) {
  return `Another program is using the files of ${named(failures)}, so some of them are out of place. Nothing was lost. Close any program that may have them open, then quit Unimatrix Zero and open it again to put them back.`
}

function replying(failures: RestoreFailure[]) {
  const one = failures.length === 1
  const left = one ? 'it wasn’t' : 'they weren’t'
  const replies = one ? 'the Reply' : 'the Replies'

  return `A Reply is still running in ${named(failures)}, so ${left} restored. Wait for ${replies} to finish, then click Restore again.`
}

function unexpected(failures: RestoreFailure[]) {
  const reasons = new Set(failures.map(({error}) => error.message))

  return `Something went wrong with ${named(failures)}. Nothing was lost. Click Restore to try again. What went wrong: ${[...reasons].join(' ')}`
}

function kindOf({error}: RestoreFailure) {
  if (error instanceof FilesLeftAside) return leftAside

  if (error instanceof ReplyRunning) return replying

  return isLocked(error) ? inUse : unexpected
}

/** The one message the user sees for every Tree a Restore couldn't finish. */
export function restoreFailure(
  failures: RestoreFailure[],
  restored: {trees: number; settings: boolean}
) {
  const lines = [leftAside, inUse, replying, unexpected].flatMap(line => {
    const those = failures.filter(failure => kindOf(failure) === line)

    return those.length > 0 ? [line(those)] : []
  })

  if (restored.trees > 0) lines.push('Everything else was restored.')
  else if (restored.settings) lines.push('The Settings were restored.')

  return new Error(lines.join(' '))
}
