import fs from 'node:fs'
import path from 'node:path'
import {z} from 'zod'

/** In Codex's order (`codex-skills`). */
const MANIFESTS = [
  '.codex-plugin/plugin.json',
  '.claude-plugin/plugin.json',
  '.cursor-plugin/plugin.json',
]

const NameSchema = z.looseObject({name: z.string().optional()})

function isFile(file: string) {
  return fs.statSync(file, {throwIfNoEntry: false})?.isFile() ?? false
}

/** Codex reads only the first manifest present; null when it can't be read. */
function nameIn(folder: string) {
  const manifest = MANIFESTS.map(file => path.join(folder, file)).find(isFile)

  if (!manifest) return null

  try {
    const {name = ''} = NameSchema.parse(
      JSON.parse(fs.readFileSync(manifest, 'utf8'))
    )

    return name.trim() === '' ? path.basename(folder) || null : name
  } catch {
    return null
  }
}

function realFolder(skillFolder: string) {
  try {
    return path.dirname(fs.realpathSync(path.join(skillFolder, 'SKILL.md')))
  } catch {
    return skillFolder
  }
}

/**
 * The Plugin name Codex puts before the Skill's: the nearest readable
 * manifest's at or above the folder of its real `SKILL.md`, up to the disk
 * root. Null when there is none.
 */
export function pluginAbove(skillFolder: string) {
  let folder = realFolder(skillFolder)

  for (;;) {
    const name = nameIn(folder)

    if (name !== null) return name

    const parent = path.dirname(folder)

    if (parent === folder) return null

    folder = parent
  }
}
