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
  taken: 'taken',
}

const TRIES_A_SECOND = 10
const TAKEN_WITHIN_SECONDS = 10

/**
 * Files and named pipes, as a command inside either vendor's Sandbox can reach
 * no socket. The ask's folder is renamed into place, so the app never reads
 * half of one.
 *
 * Opening a pipe to read waits for a writer, forever if the app never comes.
 * Opening it both ways first (3, 5 and 7) makes the read end (4, 6 and 8) open
 * at once. With the both-ways ends closed, the first read ends at once unless
 * the app has the pipe open, even when the asks folder is gone.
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
trap 'rm -rf "$new" "$ask"' EXIT

ask_app() {
  printf '%s\\0' "$PWD" "$@" >"$new/${ASK_FILES.command}" && mv "$new" "$ask" || return
  tries=0
  while [ -d "$ask" ] && [ ! -e "$ask/${ASK_FILES.taken}" ] && [ "$tries" -lt ${TAKEN_WITHIN_SECONDS * TRIES_A_SECOND} ]; do
    tries=$((tries + 1))
    sleep ${1 / TRIES_A_SECOND}
  done

  exec 2>&9 3>&- 5>&- 7>&- 9>&-
  IFS= read -r code <&8 || cant_reach
  cat <&4 6<&- 8<&- &
  cat <&6 >&2 4<&- 8<&- &
  exec 4<&- 6<&-
  while [ -z "$code" ] && IFS= read -r code; do :; done <&8
  wait

  if [ -z "$code" ]; then
    echo ${quoted(CLOSED)} >&2
    exit 1
  fi

  exit "$code"
}

{
  mkfifo "$new/${ASK_FILES.out}" "$new/${ASK_FILES.err}" "$new/${ASK_FILES.exit}" &&
    ask_app "$@" 3<>"$new/${ASK_FILES.out}" 4<"$new/${ASK_FILES.out}" \\
      5<>"$new/${ASK_FILES.err}" 6<"$new/${ASK_FILES.err}" \\
      7<>"$new/${ASK_FILES.exit}" 8<"$new/${ASK_FILES.exit}"
} 9>&2 2>/dev/null
cant_reach
`
}

export function unixClientFile(folder: string) {
  return path.join(folder, 'uz-admin')
}

export function writeUnixClient(folder: string, asks: string) {
  writeScript(unixClientFile(folder), clientScript(asks))
}
