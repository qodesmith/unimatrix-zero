import type {Machine} from '#modules/vendor-programs/main'
import type {ProgramTarget} from '@uz/vendor-program'

import {
  quoted,
  runningBuild,
  writeGitWrapperFor,
  writeScript,
} from '#modules/git-wrapper/main'
import {developerFolderFor, gitFolderFor} from '#modules/vendor-programs/main'
import {programOf} from '@uz/vendor-program'
import path from 'node:path'

/** Worded for the AI, so it finds another way rather than urge an install. */
const NOT_INSTALLED = `  *)
    echo "$tool isn't on this Mac, and the user can't install it. Find another way that doesn't need $tool." >&2
    exit 127
    ;;
esac`

const NO_GIT = `  git)
    echo "git: not installed on this Mac" >&2
    exit 127
    ;;
${NOT_INSTALLED}`

function runningGit(gitProgram: string) {
  const {subPrograms, lines} = runningBuild(gitProgram)

  return `  git)
    program=${quoted(gitProgram)}
    ;;
  git-upload-pack | git-receive-pack | git-upload-archive | git-shell)
    program=${subPrograms}/$tool
    ;;
${NOT_INSTALLED}

${lines}`
}

/** A stub in `/usr/bin` runs this as `xcrun <tool> <args...>`. */
function xcrunScript(gitProgram: string | null) {
  return `#!/bin/sh
# Written by Unimatrix Zero at every launch. Changes made here are lost.
tool=$1
[ $# -gt 0 ] && shift

case $tool in
${gitProgram ? runningGit(gitProgram) : NO_GIT}
`
}

/**
 * Answers every stub in `/usr/bin`, so none opens the install dialog (ADR
 * 0025). `gitProgram` may not exist yet: the script looks on every call.
 */
export function writeDeveloperFolder(
  folder: string,
  gitProgram: string | null
) {
  writeScript(path.join(folder, 'usr', 'bin', 'xcrun'), xcrunScript(gitProgram))
}

/**
 * Writes the folders `claude` and Codex reach the app's `git` through. Call it
 * before any host starts, so the stubs find the script.
 */
export function writeProgramFolders(
  machine: Machine,
  gitTarget: ProgramTarget | null,
  gitExes: string
) {
  const developerFolder = developerFolderFor(machine)

  if (developerFolder) {
    writeDeveloperFolder(developerFolder, gitTarget && programOf(gitTarget))
  }

  const gitFolder = gitFolderFor(machine)

  if (gitFolder && gitTarget) {
    writeGitWrapperFor(gitFolder, programOf(gitTarget), {
      ...machine,
      builds: gitExes,
    })
  }
}
