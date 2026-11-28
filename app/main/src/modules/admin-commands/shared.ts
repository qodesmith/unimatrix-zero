import path from 'node:path'

export const NO_REPLY =
  'uz-admin: Unimatrix Zero could not tell which conversation asked for admin rights. Run the command from the working folder.'

export const DENIED = 'uz-admin: the user said no on the card.'

/** The command as the card names it. */
export function shownCommand(args: string[]) {
  return args
    .map(arg => (/[\s"]/.test(arg) ? JSON.stringify(arg) : arg))
    .join(' ')
}

function isInside(folder: string, inner: string) {
  const relative = path.relative(folder, inner)

  return !relative.startsWith('..') && !path.isAbsolute(relative)
}

/**
 * A command starts in its Tree's folder. One that moved elsewhere can still
 * be placed while a single Reply is streaming.
 */
export function replyRunningAt<T extends {treeId: string}>(
  streaming: T[],
  treeFolderFor: (treeId: string) => string,
  folder: string
) {
  const here = streaming.filter(({treeId}) =>
    isInside(treeFolderFor(treeId), folder)
  )

  const [only, ...others] = here.length > 0 ? here : streaming

  return only && others.length === 0 ? only : null
}
