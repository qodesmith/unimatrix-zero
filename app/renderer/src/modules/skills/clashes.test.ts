import {expect, it} from 'vitest'

import {onWithItsName} from './clashes'
import {folderEntry, pluginEntry, skill} from './fake-main'

const noSwitches = {folderSkills: [], pluginSkills: [], ownSkills: []}

it('finds the Skill on in the Tree with an off Skill’s name, in any case, from a library folder, a Plugin or the Tree’s files', () => {
  const skills = folderEntry({skills: [skill('Review')]})

  const writer = pluginEntry({
    skills: [skill('draft', {namespace: 'Writer'})],
  })

  const library = {folders: [skills], plugins: [writer]}

  expect(
    onWithItsName(
      library,
      {...noSwitches, folderSkills: [{folderId: skills.id, name: 'Review'}]},
      {name: 'review', namespace: null}
    )
  ).toEqual({name: 'Review', origin: {type: 'folder', folder: skills.folder}})

  expect(
    onWithItsName(
      library,
      {...noSwitches, pluginSkills: [{pluginId: writer.id, name: 'draft'}]},
      {name: 'draft', namespace: 'writer'}
    )
  ).toEqual({
    name: 'Writer:draft',
    origin: {type: 'plugin', name: writer.name, folder: writer.folder},
  })

  expect(
    onWithItsName(
      library,
      {
        ...noSwitches,
        ownSkills: [
          {
            path: '.agents/skills/review',
            name: 'review',
            namespace: null,
            on: true,
          },
        ],
      },
      {name: 'REVIEW', namespace: null}
    )
  ).toEqual({
    name: 'review',
    origin: {type: 'tree', path: '.agents/skills/review'},
  })
})

it('finds none when the Skills with its name are off in the Tree', () => {
  const skills = folderEntry({skills: [skill('review'), skill('pdf')]})

  expect(
    onWithItsName(
      {folders: [skills], plugins: []},
      {
        folderSkills: [{folderId: skills.id, name: 'pdf'}],
        pluginSkills: [],
        ownSkills: [
          {
            path: '.claude/skills/review',
            name: 'review',
            namespace: null,
            on: false,
          },
        ],
      },
      {name: 'review', namespace: null}
    )
  ).toBeNull()
})
