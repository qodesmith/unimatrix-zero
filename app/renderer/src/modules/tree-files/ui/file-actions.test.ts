import {expect, it} from 'vitest'

import {fileDetails} from '../fake-main'
import {fileActionsOf, notOpenedNote} from './file-actions'

function labelsOf(details: Parameters<typeof fileActionsOf>[0]) {
  return fileActionsOf(details).map(({label}) => label)
}

it.each([
  ['explorer', 'Show in File Explorer'],
  ['other', 'Show in folder'],
] as const)(
  'labels Reveal for the %s file manager "%s"',
  (fileManager, label) => {
    const file = fileDetails('notes.txt', {fileManager})

    expect(fileActionsOf(file)).toContainEqual({
      label,
      command: {type: 'tree-file.reveal', fileId: file.id},
    })
    expect(labelsOf(file)).not.toContain('Reveal in Finder')
  }
)

it('never opens a file that isn’t a document with its app, and says so, offering Reveal in Finder and the editor', () => {
  const file = fileDetails('start.bat', {
    notOpened: 'not-a-document',
    editor: 'Cursor',
  })

  expect(notOpenedNote(file)).toBe(
    'The app opens only documents, and this kind of file can run as a program.'
  )
  expect(fileActionsOf(file)).toEqual([
    {
      label: 'Reveal in Finder',
      command: {type: 'tree-file.reveal', fileId: file.id},
    },
    {
      label: 'Open in Cursor',
      command: {type: 'tree-file.open', fileId: file.id, with: 'editor'},
    },
  ])
})

it('offers only Save a copy… for a file that isn’t a document at an earlier Turn', () => {
  const file = fileDetails('start.bat', {
    notOpened: 'not-a-document',
    onDisk: false,
  })

  expect(fileActionsOf(file)).toEqual([
    {
      label: 'Save a copy…',
      command: {type: 'tree-file.save-copy', fileId: file.id},
    },
  ])
})
