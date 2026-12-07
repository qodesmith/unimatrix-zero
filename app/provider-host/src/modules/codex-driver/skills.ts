import type {AppServer} from './app-server'
import type {ReplyRequest} from '@uz/contract/host'

import fs from 'node:fs/promises'
import path from 'node:path'

type Skilled = Pick<ReplyRequest, 'skills' | 'skillRoots' | 'workingCopy'> & {
  vendorProgram: Pick<ReplyRequest['vendorProgram'], 'configDir'>
}

/**
 * `system` follows Built-in Skills, and `repo` holds a linked folder's own
 * Skills.
 */
const RULED_SCOPES = new Set(['user', 'admin'])

async function real(folder: string) {
  return fs.realpath(folder).catch(() => folder)
}

function isUnder(folder: string, parent: string) {
  const relative = path.relative(parent, folder)

  return !relative.startsWith('..') && !path.isAbsolute(relative)
}

export type SkillRules = Awaited<ReturnType<typeof skillRulesOf>>

/**
 * Codex keeps one list of extra roots for all its threads and forgets a
 * thread's off-rules, so every thread opening sends both again.
 */
export async function skillRulesOf(
  server: Pick<AppServer, 'request'>,
  {skills, skillRoots, workingCopy, vendorProgram}: Skilled
) {
  await server.request('skills/extraRoots/set', {extraRoots: skillRoots})

  const listed = await server.request('skills/list', {
    cwds: [workingCopy],
    forceReload: true,
  })

  const on = new Set(
    await Promise.all(skills.map(async ({folder}) => real(folder)))
  )

  // Their own switch, "Remote plugins", governs them.
  const plugins = await real(path.join(vendorProgram.configDir, 'plugins'))

  const off = await Promise.all(
    listed.data
      .flatMap(entry => entry.skills)
      .filter(skill => RULED_SCOPES.has(skill.scope))
      .map(async skill => {
        const folder = await real(path.dirname(skill.path))

        return on.has(folder) || isUnder(folder, plugins) ? [] : [skill.path]
      })
  )

  const paths = [...new Set(off.flat())].toSorted()

  return paths.length === 0
    ? {}
    : {'skills.config': paths.map(file => ({path: file, enabled: false}))}
}
