import path from 'node:path'

export const NO_REPLY =
  'uz-admin: Unimatrix Zero could not tell which conversation asked for admin rights. Run the command from the working folder.'

export const DENIED = 'uz-admin: the user said no on the card.'

export const CLOSED =
  'uz-admin: Unimatrix Zero closed before the command finished.'

/** Characters that draw nothing, or reorder the text around them. */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu

const QUOTED = /[\s"\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u

function shownArg(arg: string) {
  if (!QUOTED.test(arg)) return arg

  return JSON.stringify(arg).replaceAll(
    HIDDEN,
    hidden => `\\u{${hidden.codePointAt(0)?.toString(16)}}`
  )
}

/** The command as the card names it, so the card shows what runs. */
export function shownCommand(args: string[]) {
  return args.map(shownArg).join(' ')
}

function isInside(folder: string, inner: string) {
  const relative = path.relative(folder, inner)

  return !relative.startsWith('..') && !path.isAbsolute(relative)
}

/**
 * A command starts in its Reply's Working copy. One that moved elsewhere can
 * still be placed while a single Reply is streaming.
 */
export function replyRunningAt<T extends {treeId: string; replyId: string}>(
  streaming: T[],
  folderOfReply: (treeId: string, replyId: string) => string | null,
  folder: string
) {
  const here = streaming.filter(({treeId, replyId}) => {
    const working = folderOfReply(treeId, replyId)

    return working !== null && isInside(working, folder)
  })

  const [only, ...others] = here.length > 0 ? here : streaming

  return only && others.length === 0 ? only : null
}
