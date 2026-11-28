import {quoted, writeScript} from '#modules/git-wrapper/main'
import path from 'node:path'

const ASK = /^ask\.[A-Za-z0-9]+$/

/** Whether `name`, in the asks folder, is an ask the client has finished. */
export function isAsk(name: string) {
  return ASK.test(name)
}

/** What the client puts in its ask's folder. */
export const ASK_FILES = {
  command: 'command',
  out: 'out',
  err: 'err',
  exit: 'exit',
}

/**
 * The AI's commands run this on macOS and Linux. It asks through files and
 * named pipes in a temp folder, the one way out of both vendors' Sandboxes: a
 * command inside one can reach no socket. The ask's folder is renamed into
 * place, so the app never reads half of one. While it waits, the app sends
 * empty lines down `exit`: a line that can't be written tells the app the
 * client is gone.
 */
function clientScript(asks: string) {
  return `#!/bin/sh
# Written by Unimatrix Zero at every launch. Changes made here are lost.
asks=${quoted(asks)}

if [ $# -eq 0 ]; then
  echo 'usage: uz-admin <command> [arguments]' >&2
  exit 2
fi

not_running() {
  echo "uz-admin: Unimatrix Zero isn't running, so it can't ask for admin rights." >&2
  exit 1
}

umask 077
new=$(mktemp -d "$asks/new.XXXXXXXX" 2>/dev/null) || not_running
ask="$asks/ask.\${new##*/new.}"
mkfifo "$new/${ASK_FILES.out}" "$new/${ASK_FILES.err}" "$new/${ASK_FILES.exit}" || not_running
printf '%s\\0' "$PWD" "$@" >"$new/${ASK_FILES.command}" || not_running
mv "$new" "$ask" || not_running
trap 'rm -rf "$ask"' EXIT
cat "$ask/${ASK_FILES.out}" &
cat "$ask/${ASK_FILES.err}" >&2 &
code=
while IFS= read -r code && [ -z "$code" ]; do :; done <"$ask/${ASK_FILES.exit}"
wait

if [ -z "$code" ]; then
  echo 'uz-admin: Unimatrix Zero closed before the command finished.' >&2
  exit 1
fi

exit "$code"
`
}

export function unixClientFile(folder: string) {
  return path.join(folder, 'uz-admin')
}

export function writeUnixClient(folder: string, asks: string) {
  writeScript(unixClientFile(folder), clientScript(asks))
}
