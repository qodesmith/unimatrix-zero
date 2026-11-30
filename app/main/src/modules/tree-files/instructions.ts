import fs from 'node:fs'
import path from 'node:path'

/**
 * Read by the app in place of the vendor programs, which read none
 * (`claude-no-claude-md`, `codex-no-project-docs`).
 */
const INSTRUCTION_FILES = ['CLAUDE.md', 'AGENTS.md']

/** Codex's own default cap on a project's instructions. */
const MOST_INSTRUCTION_BYTES = 32 * 1024

export interface FolderInstructions {
  /** Every file name that holds the text, as one is often a link to another. */
  names: string[]
  text: string
  cut: boolean
}

function read(file: string) {
  let handle: number | null = null

  try {
    if (!fs.statSync(file).isFile()) return null

    handle = fs.openSync(file, 'r')

    const bytes = Buffer.alloc(MOST_INSTRUCTION_BYTES + 1)
    const length = fs.readSync(handle, bytes, 0, bytes.length, 0)

    return {
      text: bytes
        .subarray(0, Math.min(length, MOST_INSTRUCTION_BYTES))
        .toString('utf8'),
      cut: length > MOST_INSTRUCTION_BYTES,
    }
  } catch {
    return null
  } finally {
    if (handle !== null) fs.closeSync(handle)
  }
}

/** A folder's own instructions at its root; its parents are never read. */
export function instructionsIn(folder: string): FolderInstructions[] {
  const found: FolderInstructions[] = []

  for (const name of INSTRUCTION_FILES) {
    const file = read(path.join(folder, name))

    if (file === null || file.text.trim() === '') continue

    const same = found.find(earlier => earlier.text === file.text)

    if (same) same.names.push(name)
    else found.push({names: [name], ...file})
  }

  return found
}
