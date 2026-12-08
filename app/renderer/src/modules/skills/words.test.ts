import {expect, it} from 'vitest'

import {folderEntry, pluginEntry, skill} from './fake-main'
import {clashLine, markedNames, onInsteadLine} from './words'

it('marks each Skill a folder or another Plugin also holds, by the name Claude or Codex knows it by', () => {
  const writer = pluginEntry({skills: [skill('pdf'), skill('edit')]})

  const kit = pluginEntry({
    name: 'Kit',
    skills: [skill('pdf', {namespace: 'Kit'})],
  })

  const reviewKit = pluginEntry({
    name: 'review-kit',
    skills: [skill('LINT', {namespace: 'review-kit'})],
  })

  const odd = folderEntry({
    folder: '/Users/sam/odd',
    skills: [skill('Review Kit:fmt')],
  })

  const library = {
    folders: [folderEntry(), odd],
    plugins: [
      writer,
      kit,
      pluginEntry({
        name: 'Review Kit',
        folder: '/Users/sam/plugins/review',
        skills: [
          skill('lint', {namespace: 'Review Kit'}),
          skill('fmt', {namespace: 'Review Kit'}),
        ],
      }),
      reviewKit,
    ],
  }

  expect(markedNames(library, writer)).toBe(
    'pdf (also in /Users/sam/skills), edit'
  )
  expect(markedNames(library, kit)).toBe('pdf')
  expect(markedNames(library, reviewKit)).toBe(
    'LINT (also in the Plugin “Review Kit”)'
  )
  expect(markedNames(library, odd)).toBe(
    'Review Kit:fmt (also in the Plugin “Review Kit”)'
  )
})

it('names each Plugin’s folder in a clash between two Plugins with one name', () => {
  expect(
    clashLine({
      name: 'Writer:draft',
      on: {type: 'plugin', name: 'Writer', folder: '/Users/sam/old/writer'},
      off: {
        type: 'plugin',
        name: 'Writer',
        folder: '/Users/sam/plugins/writer',
      },
    })
  ).toBe(
    'Only one Skill named “Writer:draft” can be on in a Tree: the one from the Plugin “Writer” at /Users/sam/old/writer is on, and the one from the Plugin “Writer” at /Users/sam/plugins/writer is off.'
  )
})

it('says which Skill with its name is on, and that turning this one on turns that one off', () => {
  expect(
    onInsteadLine({
      name: 'review',
      origin: {type: 'tree', path: '.claude/skills/review'},
    })
  ).toBe(
    'Off: “review” from .claude/skills/review in the Tree’s files is on. Turning this one on turns that one off.'
  )
})

it('names a Tree’s own Skill by its folder in the Tree’s files, in a clash', () => {
  expect(
    clashLine({
      name: 'review',
      on: {type: 'folder', folder: '/Users/sam/skills'},
      off: {type: 'tree', path: '.agents/skills/review'},
    })
  ).toBe(
    'Only one Skill named “review” can be on in a Tree: the one from /Users/sam/skills is on, and the one from .agents/skills/review in the Tree’s files is off.'
  )
})
