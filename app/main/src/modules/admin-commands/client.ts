import {quoted, writeScript} from '#modules/git-wrapper/main'
import path from 'node:path'

import {CANT_REACH, CLOSED} from './shared'

const ASK = /^ask\.[A-Za-z0-9]+$/

export function isAsk(name: string) {
  return ASK.test(name)
}

export const ASK_FILES = {
  command: 'command',
  out: 'out',
  err: 'err',
  exit: 'exit',
}

/**
 * Files and named pipes, as a command inside either vendor's Sandbox can reach
 * no socket. The ask's folder is renamed into place, so the app never reads
 * half of one.
 */
function clientScript(asks: string) {
  return `#!/bin/sh
# Written by Unimatrix Zero at every launch. Changes made here are lost.
asks=${quoted(asks)}

if [ $# -eq 0 ]; then
  echo 'usage: uz-admin <command> [arguments]' >&2
  exit 2
fi

cant_reach() {
  echo ${quoted(CANT_REACH)} >&2
  exit 1
}

umask 077
new=$(mktemp -d "$asks/new.XXXXXXXX" 2>/dev/null) || cant_reach
ask="$asks/ask.\${new##*/new.}"
mkfifo "$new/${ASK_FILES.out}" "$new/${ASK_FILES.err}" "$new/${ASK_FILES.exit}" || cant_reach
printf '%s\\0' "$PWD" "$@" >"$new/${ASK_FILES.command}" || cant_reach
mv "$new" "$ask" || cant_reach
trap 'rm -rf "$ask"' EXIT
cat "$ask/${ASK_FILES.out}" 2>/dev/null &
cat "$ask/${ASK_FILES.err}" >&2 2>/dev/null &
code=
{ while IFS= read -r code && [ -z "$code" ]; do :; done <"$ask/${ASK_FILES.exit}"; } 2>/dev/null
wait

if [ -z "$code" ]; then
  [ -d "$ask" ] || cant_reach
  echo ${quoted(CLOSED)} >&2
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
