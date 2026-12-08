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
      {name: 'pdf', folder: first, namespace: null},
      {name: 'PDF', folder: second, namespace: null},
    ],
    path.join(root, 'config'),
    process.platform
  )

  const skills = path.join(folders[0] ?? '', 'skills')

  expect(fs.readdirSync(skills)).toEqual(['pdf'])
  expect(fs.realpathSync(path.join(skills, 'pdf'))).toBe(fs.realpathSync(first))
  expect(allowed).toEqual(['library:pdf'])
})

it('gives its own plugin another name when one of the user’s is called library in any case, on Claude', () => {
  const {folders, allowed} = skillSet(
    [
      {name: 'pdf', folder: skillFolder('pdf'), namespace: null},
      {name: 'lint', folder: skillFolder('lint'), namespace: 'Library'},
      {name: 'csv', folder: skillFolder('csv'), namespace: 'Library 2'},
    ],
    path.join(root, 'config'),
    process.platform
  )

  expect(folders.map(pluginName)).toEqual([
    {name: 'Library'},
    {name: 'library-2'},
    {name: 'library-3'},
  ])
  expect(allowed).toEqual(['Library:lint', 'library-2:csv', 'library-3:pdf'])
})

it('names a plugin in kebab-case after a Plugin whose name Claude refuses, or plugin when none of it is left, which two Plugins can share, and leaves any other name as it is', () => {
  const {folders, allowed} = skillSet(
    [
      {name: 'lint', folder: skillFolder('lint'), namespace: 'Review Kit'},
      {name: 'format', folder: skillFolder('format'), namespace: 'review-kit'},
      {name: 'pdf', folder: skillFolder('pdf'), namespace: 'Docs: @Team/Tools'},
      {name: 'csv', folder: skillFolder('csv'), namespace: 'Data_Kit.v2'},
      {name: 'zip', folder: skillFolder('zip'), namespace: '@ :'},
    ],
    path.join(root, 'config'),
    process.platform
  )

  expect(folders.map(pluginName)).toEqual([
    {name: 'Data_Kit.v2'},
    {name: 'docs-team-tools'},
    {name: 'plugin'},
    {name: 'review-kit'},
  ])
  expect(allowed).toEqual([
    'Data_Kit.v2:csv',
    'docs-team-tools:pdf',
    'plugin:zip',
    'review-kit:lint',
    'review-kit:format',
  ])
})
