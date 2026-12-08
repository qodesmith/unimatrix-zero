import type {AppServer} from './app-server'
import type {SkillScope} from './protocol/v2/SkillScope'
import type {Method, ParamsOf, ResponseOf} from './wire'

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, expect, it} from 'vitest'

import {skillRulesOf} from './skills'

const made: string[] = []

afterEach(() => {
  for (const folder of made.splice(0)) {
    fs.rmSync(folder, {recursive: true, force: true})
  }
})

function root() {
  const folder = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'uz-codex-skills-'))
  )

  made.push(folder)

  return folder
}

function skillIn(folder: string) {
  fs.mkdirSync(folder, {recursive: true})
  fs.writeFileSync(path.join(folder, 'SKILL.md'), '---\nname: x\n---\n')

  return folder
}

function listing(skills: {folder: string; scope: SkillScope}[]) {
  return {
    data: [
      {
        cwd: '/tree',
        errors: [],
        skills: skills.map(({folder, scope}) => ({
          name: path.basename(folder),
          description: '',
          path: path.join(folder, 'SKILL.md'),
          scope,
          enabled: true,
          pluginId: null,
        })),
      },
    ],
  }
}

function fakeAppServer(listed: ReturnType<typeof listing>) {
  const requests: {method: Method; params: unknown}[] = []

  const server: Pick<AppServer, 'request'> = {
    async request<M extends Method>(method: M, params: ParamsOf<M>) {
      requests.push({method, params})

      const answer = method === 'skills/list' ? listed : {}

      return answer as ResponseOf<M>
    },
  }

  return {server, requests}
}

it('points Codex at every library Skill, rescans the Tree’s working copy, and turns off each user, admin or repo Skill the Tree hasn’t on, the working copy’s own and those above it included, by its path, whichever path reaches an on one', async () => {
  const base = root()
  const configDir = path.join(base, 'codex-home')
  const library = skillIn(path.join(base, 'library', 'on'))
  const linked = path.join(base, 'home', '.agents', 'skills', 'on-linked')
  fs.mkdirSync(path.dirname(linked), {recursive: true})
  fs.symlinkSync(library, linked)
  const stray = skillIn(path.join(base, 'home', '.agents', 'skills', 'stray'))
  const offLibrary = skillIn(path.join(base, 'library', 'off'))
  const admin = skillIn(path.join(base, 'etc', 'codex', 'skills', 'admin'))
  const above = skillIn(path.join(base, '.agents', 'skills', 'above'))
  const own = path.join(base, 'tree', '.agents', 'skills')
  const ownOn = skillIn(path.join(own, 'on'))
  const ownOff = skillIn(path.join(own, 'off'))

  const {server, requests} = fakeAppServer(
    listing([
      {folder: library, scope: 'user'},
      {folder: linked, scope: 'user'},
      {folder: stray, scope: 'user'},
      {folder: offLibrary, scope: 'user'},
      {folder: admin, scope: 'admin'},
      {folder: path.join(configDir, 'skills', '.system', 'b'), scope: 'system'},
      {folder: ownOn, scope: 'repo'},
      {folder: ownOff, scope: 'repo'},
      {folder: above, scope: 'repo'},
    ])
  )

  const rules = await skillRulesOf(server, {
    skills: [
      {name: 'on', folder: library, namespace: null},
      {name: 'on', folder: ownOn, namespace: null},
    ],
    skillRoots: [library, offLibrary],
    workingCopy: path.join(base, 'tree'),
    vendorProgram: {configDir},
  })

  expect(requests).toEqual([
    {
      method: 'skills/extraRoots/set',
      params: {extraRoots: [library, offLibrary]},
    },
    {
      method: 'skills/list',
      params: {cwds: [path.join(base, 'tree')], forceReload: true},
    },
  ])
  expect(rules).toEqual({
    'skills.config': [above, admin, stray, offLibrary, ownOff].map(folder => ({
      path: path.join(folder, 'SKILL.md'),
      enabled: false,
    })),
  })
})

it('leaves the remote plugins’ Skills to their own switch, and sets no rule when every listed Skill may stay', async () => {
  const base = root()
  const configDir = path.join(base, 'codex-home')

  const fromPlugin = skillIn(
    path.join(configDir, 'plugins', 'cache', 'drive', 'skills', 'docs')
  )

  const {server} = fakeAppServer(listing([{folder: fromPlugin, scope: 'user'}]))

  expect(
    await skillRulesOf(server, {
      skills: [],
      skillRoots: [],
      workingCopy: path.join(base, 'tree'),
      vendorProgram: {configDir},
    })
  ).toEqual({})
})

it('turns off a user Skill under CODEX_HOME/plugins but outside the remote plugins’ cache', async () => {
  const base = root()
  const configDir = path.join(base, 'codex-home')
  const placed = skillIn(path.join(configDir, 'plugins', 'library', 'docs'))

  const {server} = fakeAppServer(listing([{folder: placed, scope: 'user'}]))

  expect(
    await skillRulesOf(server, {
      skills: [],
      skillRoots: [],
      workingCopy: path.join(base, 'tree'),
      vendorProgram: {configDir},
    })
  ).toEqual({
    'skills.config': [{path: path.join(placed, 'SKILL.md'), enabled: false}],
  })
})

it('sends an app-server every extra root it was sent before, so a thread in another Tree keeps its Working copy’s Skills, and a new app-server only the roots it is sent', async () => {
  const base = root()
  const first = fakeAppServer(listing([]))
  const next = fakeAppServer(listing([]))

  const skilled = {
    skills: [],
    workingCopy: path.join(base, 'tree'),
    vendorProgram: {configDir: path.join(base, 'codex-home')},
  }

  await skillRulesOf(first.server, {...skilled, skillRoots: ['/a', '/b']})
  await skillRulesOf(first.server, {...skilled, skillRoots: ['/b', '/c']})
  await skillRulesOf(next.server, {...skilled, skillRoots: ['/c']})

  function rootsSent({requests}: ReturnType<typeof fakeAppServer>) {
    return requests.flatMap(({method, params}) =>
      method === 'skills/extraRoots/set' ? [params] : []
    )
  }

  expect(rootsSent(first)).toEqual([
    {extraRoots: ['/a', '/b']},
    {extraRoots: ['/a', '/b', '/c']},
  ])
  expect(rootsSent(next)).toEqual([{extraRoots: ['/c']}])
})
