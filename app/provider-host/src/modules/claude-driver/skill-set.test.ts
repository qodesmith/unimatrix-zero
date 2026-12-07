import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {beforeEach, expect, it} from 'vitest'

import {skillSet} from './skill-set'

let root: string

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-skill-set-'))
})

function skillFolder(name: string) {
  const folder = path.join(root, 'library', name)
  fs.mkdirSync(folder, {recursive: true})

  return folder
}

function pluginName(folder: string) {
  return JSON.parse(
    fs.readFileSync(path.join(folder, '.claude-plugin', 'plugin.json'), 'utf8')
  )
}

it('links one Skill per name in any case in each plugin, the first one given', () => {
  const first = skillFolder('first')
  const second = skillFolder('second')

  const {folders, allowed} = skillSet(
    [
      {name: 'pdf', folder: first, plugin: null},
      {name: 'PDF', folder: second, plugin: null},
    ],
    path.join(root, 'config'),
    process.platform
  )

  const skills = path.join(folders[0] ?? '', 'skills')

  expect(fs.readdirSync(skills)).toEqual(['pdf'])
  expect(fs.realpathSync(path.join(skills, 'pdf'))).toBe(fs.realpathSync(first))
  expect(allowed).toEqual(['library:pdf'])
})

it('gives its own plugin another name when one of the user’s is called library in any case', () => {
  const {folders, allowed} = skillSet(
    [
      {name: 'pdf', folder: skillFolder('pdf'), plugin: null},
      {name: 'lint', folder: skillFolder('lint'), plugin: 'Library'},
    ],
    path.join(root, 'config'),
    process.platform
  )

  expect(folders.map(pluginName)).toEqual([
    {name: 'Library'},
    {name: 'library-2'},
  ])
  expect(allowed).toEqual(['Library:lint', 'library-2:pdf'])
})
