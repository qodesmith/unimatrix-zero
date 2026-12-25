import type {ArchivedTree} from './format'

import {FilesLeftAside, isLocked} from '#modules/tree-files/main'

interface Failure {
  tree: Pick<ArchivedTree, 'title'>
  error: Error
}

function named(failures: Failure[]) {
  const names = failures.map(({tree}) => `“${tree.title ?? 'Untitled Tree'}”`)

  return new Intl.ListFormat('en-US').format(names)
}

function inUse(failures: Failure[], others: number) {
  const left = failures.length === 1 ? 'it wasn’t' : 'they weren’t'
  const rest = others === 0 ? '' : ' Everything else was restored.'

  return `Another program is using the files of ${named(failures)}, so ${left} restored. Nothing was lost.${rest} Close any program that may have them open, or wait a minute, then click Restore again.`
}

function leftAside(failures: Failure[]) {
  return `Another program is using the files of ${named(failures)}, so the app couldn’t finish. Nothing was lost, but some files are out of place. Close any program that may have them open, then quit Unimatrix Zero and open it again to put them back.`
}

/** The one error the user sees, for the Trees a Restore couldn't write. */
export function restoreFailure(failures: Failure[], restored: number) {
  const aside = failures.filter(({error}) => error instanceof FilesLeftAside)

  if (aside.length > 0) return new Error(leftAside(aside))

  const other = failures.find(({error}) => !isLocked(error))

  return other?.error ?? new Error(inUse(failures, restored))
}
