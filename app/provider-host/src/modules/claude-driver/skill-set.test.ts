import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {beforeEach, expect, it} from 'vitest'

import {skillSetFolder} from './skill-set'

let root: string

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-skill-set-'))
})

function skillFolder(name: string) {
  const folder = path.join(root, 'library', name)
  fs.mkdirSync(folder, {recursive: true})

  return folder
}

it('links one Skill per name in any case, the first one given', () => {
  const first = skillFolder('first')
  const second = skillFolder('second')

  const set = skillSetFolder(
    [
      {name: 'pdf', folder: first},
      {name: 'PDF', folder: second},
    ],
    path.join(root, 'config'),
    process.platform
  )

  const skills = path.join(set, 'skills')

  expect(fs.readdirSync(skills)).toEqual(['pdf'])
  expect(fs.realpathSync(path.join(skills, 'pdf'))).toBe(fs.realpathSync(first))
})
