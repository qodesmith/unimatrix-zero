import {MIB} from '@uz/contract/sizes'
import {expect, it} from 'vitest'

import {
  archiveLine,
  missingAttachmentsLine,
  partRows,
  reportForRefusal,
} from './archive-words'

const TREE = '00000000-0000-4000-8000-000000000000'

it('says an Archive of everything with no Trees holds your Settings, System prompt library and Themes', () => {
  expect(archiveLine({kind: 'everything'}, 0)).toBe(
    'Your Settings, System prompt library and Themes, in one file you can restore later. Sign-ins are never included.'
  )
})

it('says an Archive of everything holds one Tree in the singular', () => {
  expect(archiveLine({kind: 'everything'}, 1)).toBe(
    'Your 1 Tree plus your Settings, System prompt library and Themes, in one file you can restore later. Sign-ins are never included.'
  )
})

it('says an Archive of everything holds more Trees in the plural', () => {
  expect(archiveLine({kind: 'everything'}, 3)).toBe(
    'All 3 Trees plus your Settings, System prompt library and Themes, in one file you can restore later. Sign-ins are never included.'
  )
})

it('says an Archive of one Tree holds everything in it and never sign-ins', () => {
  expect(
    archiveLine({kind: 'tree', treeId: TREE, treeName: 'Lisbon trip'}, 1)
  ).toBe(
    'Everything in this Tree, in one file you can restore later, on this computer or another. Sign-ins are never included.'
  )
})

it('lists one Tree’s parts with its own files, says none for an empty part, and leaves out the app’s data', () => {
  expect(
    partRows(
      {kind: 'tree', treeId: TREE, treeName: 'Lisbon trip'},
      {
        turns: 2 * MIB,
        attachments: 0,
        treeFiles: 30 * MIB,
        providerSessions: 4 * MIB,
        appData: null,
      }
    )
  ).toEqual([
    ['Turns and System prompts', '2 MiB'],
    ['Attachments', 'none'],
    ['The Tree’s files, every version', '30 MiB'],
    ['Provider sessions, so Threads continue exactly', '4 MiB'],
  ])
})

it('lists everything’s parts with each Tree’s files and the app’s data', () => {
  expect(
    partRows(
      {kind: 'everything'},
      {
        turns: 5 * MIB,
        attachments: 12 * MIB,
        treeFiles: 300 * MIB,
        providerSessions: 20 * MIB,
        appData: 40 * 1024,
      }
    )
  ).toEqual([
    ['Turns and System prompts', '5 MiB'],
    ['Attachments', '12 MiB'],
    ['Each Tree’s files, every version', '300 MiB'],
    ['Provider sessions, so Threads continue exactly', '20 MiB'],
    ['Settings, System prompt library and Themes', '40 KiB'],
  ])
})

it('says nothing when no attachment is missing', () => {
  expect(missingAttachmentsLine(0)).toBeNull()
})

it('says one attachment is missing in the singular', () => {
  expect(missingAttachmentsLine(1)).toBe(
    '1 attachment is missing and won’t be in the Archive.'
  )
})

it('says more attachments are missing in the plural', () => {
  expect(missingAttachmentsLine(3)).toBe(
    '3 attachments are missing and won’t be in the Archive.'
  )
})

it('offers to report an Archive that can’t read the app’s own files, and no other refusal', () => {
  expect(
    reportForRefusal(
      'Unimatrix Zero can’t read some of its own files, so it can’t make this Archive. Restart the app and try again, and if that doesn’t help, report the problem.'
    )
  ).toEqual({kind: 'own-files-unreadable'})
  expect(reportForRefusal('That Tree is gone.')).toBeNull()
})
