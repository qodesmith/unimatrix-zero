import {quoted, writeScript} from '#modules/git-wrapper/main'
import {ADMIN_TOKEN_VARIABLE} from '@uz/contract/host'
import path from 'node:path'

const ASK = /^ask\.(?<pid>\d+)$/

export function askpassFile(folder: string) {
  return path.join(folder, 'askpass')
}

export function askFile(folder: string, pid: number) {
  return path.join(folder, `ask.${pid}`)
}

export function answerFile(folder: string, pid: number) {
  return path.join(folder, `answer.${pid}`)
}

/** The helper's pid, when `name` is a finished ask. */
export function askerOf(name: string) {
  const pid = ASK.exec(name)?.groups?.pid

  return pid === undefined ? null : Number(pid)
}

/**
 * `sudo` runs this and reads the password from its stdout. The ask is renamed
 * into place, so the app never reads half of one. The answer comes through a
 * pipe, so the password never rests in a file.
 */
export function askpassScript(folder: string) {
  return `#!/bin/sh
# Written by Unimatrix Zero at every launch. Changes made here are lost.
dir=${quoted(folder)}
umask 077
answer="$dir/answer.$$"
mkfifo "$answer" || exit 1
trap 'rm -f "$answer"' EXIT
printf '%s\\n%s\\n' "$${ADMIN_TOKEN_VARIABLE}" "$PWD" >"$dir/ask.$$.writing" || exit 1
mv "$dir/ask.$$.writing" "$dir/ask.$$" || exit 1
IFS= read -r reply <"$answer"

case $reply in
  ok:*)
    printf '%s\\n' "\${reply#ok:}"
    exit 0
    ;;
  no:?*)
    printf '%s\\n' "\${reply#no:}" >&2
    ;;
esac

exit 1
`
}

export function writeAskpass(folder: string) {
  writeScript(askpassFile(folder), askpassScript(folder))
}
