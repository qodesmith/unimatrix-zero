import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {beforeEach, describe, expect, it} from 'vitest'

import {ownSkillsIn} from './own'

let copy: string

beforeEach(() => {
  copy = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'uz-own-')))
})

function write(file: string, text: string) {
  fs.mkdirSync(path.dirname(file), {recursive: true})
  fs.writeFileSync(file, text)
}

function skill(folder: string, name: string) {
  write(path.join(copy, folder, 'SKILL.md'), `---\nname: ${name}\n---\n`)
}

function paths() {
  return ownSkillsIn(copy).map(({path: at, name}) => [at, name])
}

describe("a Working copy's own Skills", () => {
  it('are those in .agents/skills, then .claude/skills, at its root only', () => {
    skill('.claude/skills/zip', 'zip')
    skill('.agents/skills/review', 'review')
    skill('packages/web/.agents/skills/nested', 'nested')
    skill('skills/loose', 'loose')

    expect(paths()).toEqual([
      ['.agents/skills/review', 'review'],
      ['.claude/skills/zip', 'zip'],
    ])
  })

  it('hold a .claude/skills link to an .agents/skills folder once, as the .agents/skills one', () => {
    skill('.agents/skills/review', 'review')
    fs.mkdirSync(path.join(copy, '.claude/skills'), {recursive: true})
    fs.symlinkSync(
      '../../.agents/skills/review',
      path.join(copy, '.claude/skills/review')
    )

    expect(paths()).toEqual([['.agents/skills/review', 'review']])
  })

  it('list a real folder beside such a link that has its name', () => {
    skill('.agents/skills/review', 'review')
    skill('.claude/skills/b', 'review')
    fs.symlinkSync(
      '../../.agents/skills/review',
      path.join(copy, '.claude/skills/a')
    )

    expect(paths()).toEqual([
      ['.agents/skills/review', 'review'],
      ['.claude/skills/b', 'review'],
    ])
  })

  it('keep two folders with one name, one in each, as two Skills', () => {
    skill('.agents/skills/review', 'review')
    skill('.claude/skills/review', 'review')

    expect(paths()).toEqual([
      ['.agents/skills/review', 'review'],
      ['.claude/skills/review', 'review'],
    ])
  })

  it('use one Skill per name within one folder', () => {
    skill('.agents/skills/a-review', 'review')
    skill('.agents/skills/b-review', 'Review')

    expect(paths()).toEqual([['.agents/skills/a-review', 'review']])
  })

  it('are named after a Plugin manifest at the Working copy’s root', () => {
    write(
      path.join(copy, '.claude-plugin', 'plugin.json'),
      JSON.stringify({name: 'kit'})
    )
    skill('.agents/skills/review', 'review')

    expect(ownSkillsIn(copy)).toEqual([
      {
        path: '.agents/skills/review',
        name: 'review',
        description: '',
        folder: path.join(copy, '.agents/skills/review'),
        namespace: 'kit',
      },
    ])
  })

  it('leave out a folder whose name no Skill path can hold', () => {
    skill(String.raw`.agents/skills/a\b`, 'review')
    skill('.agents/skills/review', 'review')

    expect(paths()).toEqual([['.agents/skills/review', 'review']])
  })
})
