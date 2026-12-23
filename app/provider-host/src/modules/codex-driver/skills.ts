import type {AppServer} from './app-server'
import type {ReplyRequest} from '@uz/contract/host'

import fs from 'node:fs/promises'
import path from 'node:path'

type Skilled = Pick<ReplyRequest, 'skills' | 'skillRoots' | 'workingCopy'> & {
  vendorProgram: Pick<ReplyRequest['vendorProgram'], 'configDir'>
}

/**
 * `system` is left out, as it follows Built-in Skills. `repo` also holds the
 * `.agents/skills` of every folder above the working copy, up to its git root.
 */
const RULED_SCOPES = new Set(['user', 'admin', 'repo'])

async function real(folder: string) {
  return fs.realpath(folder).catch(() => folder)
}

function isUnder(folder: string, parent: string) {
  const relative = path.relative(parent, folder)

  return !relative.startsWith('..') && !path.isAbsolute(relative)
}

type Server = Pick<AppServer, 'request'>

/**
 * Roots only accumulate: a thread opening in another Tree would otherwise drop
 * a Working copy's `.claude/skills` another thread still reads.
 */
const rootsSent = new WeakMap<Server, Set<string>>()

function rootsFor(server: Server, skillRoots: string[]) {
  const roots = rootsSent.get(server) ?? new Set()

  for (const root of skillRoots) roots.add(root)

  rootsSent.set(server, roots)

  return [...roots]
}

export type SkillRules = Awaited<ReturnType<typeof skillRulesOf>>

/**
 * Codex keeps one list of extra roots for all its threads and forgets a
 * thread's off-rules, so every thread opening sends both again.
 */
export async function skillRulesOf(
  server: Server,
  {skills, skillRoots, workingCopy, vendorProgram}: Skilled
) {
  await server.request('skills/extraRoots/set', {
    extraRoots: rootsFor(server, skillRoots),
  })

  const listed = await server.request('skills/list', {
    cwds: [workingCopy],
    forceReload: true,
  })

  const on = new Set(
    await Promise.all(skills.map(async ({folder}) => real(folder)))
  )

  // Their own switch, "Remote plugins", governs them.
  const remotePlugins = await real(
    path.join(vendorProgram.configDir, 'plugins', 'cache')
  )

  const off = await Promise.all(
    listed.data
      .flatMap(entry => entry.skills)
      .filter(skill => RULED_SCOPES.has(skill.scope))
      .map(async skill => {
        const folder = await real(path.dirname(skill.path))

        const kept = on.has(folder) || isUnder(folder, remotePlugins)

        return kept ? [] : [skill.path]
      })
  )

  const paths = [...new Set(off.flat())].toSorted()

  return paths.length === 0
    ? {}
    : {'skills.config': paths.map(file => ({path: file, enabled: false}))}
}
