import {expect, it} from 'vitest'

import {folderEntry, pluginEntry, skill} from './fake-main'
import {clashLine, markedNames} from './words'

it('marks each Skill a folder or another Plugin also holds, by the name Claude knows it by', () => {
  const writer = pluginEntry({skills: [skill('pdf'), skill('edit')]})

  const kit = pluginEntry({
    name: 'Kit',
    namespaced: true,
    skills: [skill('pdf')],
  })

  const reviewKit = pluginEntry({
    name: 'review-kit',
    namespaced: true,
    skills: [skill('LINT')],
  })

  const library = {
    folders: [folderEntry()],
    plugins: [
      writer,
      kit,
      pluginEntry({
        name: 'Review Kit',
        folder: '/Users/sam/plugins/review',
        namespaced: true,
        skills: [skill('lint')],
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
