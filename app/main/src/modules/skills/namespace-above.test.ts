import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {beforeEach, expect, it} from 'vitest'

import {namespaceAbove} from './namespace-above'

let root: string

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-namespace-above-'))
})

function write(relative: string, text: string) {
  const file = path.join(root, relative)
  fs.mkdirSync(path.dirname(file), {recursive: true})
  fs.writeFileSync(file, text)
}

function skill(relative: string) {
  write(path.join(relative, 'SKILL.md'), '---\nname: x\n---\nx.')

  return path.join(root, relative)
}

it('names a Skill after the nearest manifest at or above its folder, Codex’s before Claude’s before Cursor’s, and plainly with none', () => {
  write('kit/.cursor-plugin/plugin.json', JSON.stringify({name: 'cursor-kit'}))
  write('kit/.claude-plugin/plugin.json', JSON.stringify({name: 'claude-kit'}))
  write('kit/inner/.cursor-plugin/plugin.json', JSON.stringify({name: 'inner'}))
  write('kit/own/x/.codex-plugin/plugin.json', JSON.stringify({name: 'own'}))

  expect(namespaceAbove(skill('kit/skills/deep/x'))).toBe('claude-kit')
  expect(namespaceAbove(skill('kit/inner/skills/x'))).toBe('inner')
  expect(namespaceAbove(skill('kit/own/x'))).toBe('own')
  expect(namespaceAbove(skill('loose/x'))).toBeNull()

  write('kit/.codex-plugin/plugin.json', JSON.stringify({name: 'codex-kit'}))

  expect(namespaceAbove(path.join(root, 'kit/skills/deep/x'))).toBe('codex-kit')
})

it('walks past a manifest Codex can’t read, without trying the next kind in its folder, and names a Plugin after its folder when its manifest’s name is blank', () => {
  write('outer/.codex-plugin/plugin.json', JSON.stringify({name: '  '}))
  write('outer/inner/.codex-plugin/plugin.json', '{not json')
  write('outer/inner/.claude-plugin/plugin.json', JSON.stringify({name: 'b'}))

  expect(namespaceAbove(skill('outer/inner/skills/x'))).toBe('outer')
})

it('names a linked Skill from its real folder', () => {
  write('kit/.claude-plugin/plugin.json', JSON.stringify({name: 'kit'}))
  const outside = skill('shared/x')
  fs.mkdirSync(path.join(root, 'kit/skills'), {recursive: true})
  fs.symlinkSync(outside, path.join(root, 'kit/skills/x'), 'dir')
  write('other/.claude-plugin/plugin.json', JSON.stringify({name: 'other'}))
  const linkedIn = path.join(root, 'loose/y')
  fs.mkdirSync(path.dirname(linkedIn), {recursive: true})
  fs.symlinkSync(skill('other/skills/y'), linkedIn, 'dir')

  expect(namespaceAbove(path.join(root, 'kit/skills/x'))).toBeNull()
  expect(namespaceAbove(linkedIn)).toBe('other')
})
