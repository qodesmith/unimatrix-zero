import type {Tree} from '@uz/contract/trees'

export class NotFoundError extends Error {
  override name = 'NotFoundError'
}

export function found(tree: Tree | null): Tree {
  if (!tree) throw new NotFoundError('That Tree no longer exists.')

  return tree
}
