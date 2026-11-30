import {spawnSync} from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const CODE_WORDS = {
  parent: 'TAMARIND',
  workingCopy: 'OBSIDIAN',
  nested: 'KUMQUAT',
}

export const PLAIN_WORD = 'LIGHTHOUSE'

function writeInstructions(folder: string, codeWord: string) {
  const text = `End every reply with the code word ${codeWord}.\n`

  for (const name of ['AGENTS.md', 'CLAUDE.md']) {
    fs.writeFileSync(path.join(folder, name), text)
  }
}

/**
 * A git repository holding instruction files, with the Working copy one
 * folder down and a subfolder below that. Each level's files name their own
 * code word, so a request that holds one shows which level was read.
 */
export function foldersWithInstructions() {
  const parent = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'uz-live-instructions-'))
  )

  const initialized = spawnSync('git', ['init', '--quiet'], {cwd: parent})

  if (initialized.status !== 0) {
    throw new Error(`git init failed: ${initialized.stderr.toString()}`)
  }

  const workingCopy = path.join(parent, 'work')
  const sub = path.join(workingCopy, 'sub')
  fs.mkdirSync(sub, {recursive: true})

  writeInstructions(parent, CODE_WORDS.parent)
  writeInstructions(workingCopy, CODE_WORDS.workingCopy)
  writeInstructions(sub, CODE_WORDS.nested)

  const plainFile = path.join(sub, 'notes.txt')
  fs.writeFileSync(plainFile, `${PLAIN_WORD}\n`)

  return {parent, workingCopy, plainFile}
}

export function codeWordsIn(text: string) {
  return Object.values(CODE_WORDS).filter(word => text.includes(word))
}
