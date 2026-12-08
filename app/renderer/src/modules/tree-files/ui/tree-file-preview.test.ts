import {expect, it} from 'vitest'

import {fileDetails} from '../fake-main'
import {headerLine, opensInApp} from './tree-file-preview'

it('says what this Reply did to the file, its path and its size', () => {
  expect(
    headerLine(fileDetails('docs/notes.txt', {change: 'edited', size: 2048}))
  ).toBe('docs/notes.txt · 2 KiB · Edited by this Reply')
})

it('offers no Open to see the rest of a file that isn’t a document', () => {
  expect(
    opensInApp(fileDetails('build.log', {notOpened: 'not-a-document'}))
  ).toBe(false)
})
