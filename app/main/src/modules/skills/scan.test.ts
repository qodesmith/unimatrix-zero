import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {beforeEach, describe, expect, it} from 'vitest'

import {scanSkillFolder} from './scan'

let root: string

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-skills-scan-'))
})

function write(file: string, text: string) {
  fs.mkdirSync(path.dirname(file), {recursive: true})
  fs.writeFileSync(file, text)
}

describe('a Skill folder', () => {
  it('is one Skill when it holds SKILL.md, named and described by its frontmatter', () => {
    const folder = path.join(root, 'pdf')
    write(
      path.join(folder, 'SKILL.md'),
      '---\nname: pdf-tools\ndescription: Reads PDFs.\n---\n# PDF\n'
    )
    write(path.join(folder, 'inner', 'SKILL.md'), '---\nname: inner\n---\n')

    expect(scanSkillFolder(folder)).toEqual({
      missing: false,
      skills: [
        {
          name: 'pdf-tools',
          description: 'Reads PDFs.',
          folder,
          namespace: null,
          leftOut: [],
        },
      ],
    })
  })

  it('otherwise holds a Skill in each visible child folder with SKILL.md, by name', () => {
    write(path.join(root, 'zip', 'SKILL.md'), '---\nname: zip\n---\n')
    write(path.join(root, 'csv', 'SKILL.md'), '---\nname: csv\n---\n')
    write(path.join(root, '.hidden', 'SKILL.md'), '---\nname: hidden\n---\n')
    write(path.join(root, 'notes', 'README.md'), 'Not a Skill')
    write(path.join(root, 'loose.md'), 'Not a Skill')

    expect(scanSkillFolder(root)).toEqual({
      missing: false,
      skills: [
        {
          name: 'csv',
          description: '',
          folder: path.join(root, 'csv'),
          namespace: null,
          leftOut: [],
        },
        {
          name: 'zip',
          description: '',
          folder: path.join(root, 'zip'),
          namespace: null,
          leftOut: [],
        },
      ],
    })
  })

  it('falls back to the folder’s name and the body’s first line, and to no description when the frontmatter can’t be read', () => {
    write(
      path.join(root, 'plain', 'SKILL.md'),
      '\n\n  Does plain things.\nMore.'
    )
    write(
      path.join(root, 'broken', 'SKILL.md'),
      '---\nname: [unclosed\n---\nBody line.'
    )
    write(
      path.join(root, 'nameless', 'SKILL.md'),
      '---\nname: 7\ndescription: ""\n---\n\nFirst line.'
    )

    expect(scanSkillFolder(root).skills).toEqual([
      {
        name: 'broken',
        description: '',
        folder: path.join(root, 'broken'),
        namespace: null,
        leftOut: [],
      },
      {
        name: 'nameless',
        description: 'First line.',
        folder: path.join(root, 'nameless'),
        namespace: null,
        leftOut: [],
      },
      {
        name: 'plain',
        description: 'Does plain things.',
        folder: path.join(root, 'plain'),
        namespace: null,
        leftOut: [],
      },
    ])
  })

  it('leaves out a Skill whose name can’t be a folder’s', () => {
    const names = ['a/b', 'a\\b', '..', '.', 'tab\there', 'x'.repeat(65)]

    for (const [index, name] of names.entries()) {
      write(
        path.join(root, `bad-${index}`, 'SKILL.md'),
        `---\nname: ${JSON.stringify(name)}\n---\n`
      )
    }

    write(path.join(root, ' padded ', 'SKILL.md'), 'Named by its folder.')
    write(path.join(root, 'good', 'SKILL.md'), '---\nname: good\n---\n')

    expect(scanSkillFolder(root).skills).toEqual([
      {
        name: 'good',
        description: '',
        folder: path.join(root, 'good'),
        namespace: null,
        leftOut: [],
      },
    ])
  })

  it('holds one Skill per name in any case, from the first child folder by name, naming the child folders it leaves out', () => {
    write(path.join(root, 'a', 'SKILL.md'), '---\nname: zebra\n---\n')
    write(path.join(root, 'b', 'SKILL.md'), '---\nname: zebra\n---\n')
    write(path.join(root, 'c', 'SKILL.md'), '---\nname: Zebra\n---\n')

    expect(scanSkillFolder(root).skills).toEqual([
      {
        name: 'zebra',
        description: '',
        folder: path.join(root, 'a'),
        namespace: null,
        leftOut: ['b', 'c'],
      },
    ])
  })

  it('is missing, with no Skills, when it can’t be read', () => {
    expect(scanSkillFolder(path.join(root, 'gone'))).toEqual({
      missing: true,
      skills: [],
    })
  })
})
